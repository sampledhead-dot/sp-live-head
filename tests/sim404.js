/* SP-404MKII simulada para las pruebas (basada en la de TonoPad, ampliada con carpetas, renombrar, borrar, ajustes
   del proyecto y operaciones de pad), según la especificación de SparkyMK2 (docs/re).
   new Sim404({project}) → transporte { write, close, onData } + estado: fs {rutaRemota: Uint8Array}, dirs (Set), pads (bloques 1E). */
(function (root) {
  var ROOT = '/SP404REMOTE//';
  function le32(v) { return [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]; }
  function Sim(opts) {
    opts = opts || {};
    var T = root.TP.sp404._test, self = this;
    this.T = T; this.project = opts.project || 0; this.fs = {}; this.dirs = new Set(['/SP404REMOTE///ROLAND', '/SP404REMOTE///ROLAND/SP-404MKII', '/IMPORT', '/EXPORT', '/BKUP']);
    this.handles = {}; this.nextH = 3; this.pads = []; this.log = []; this.params = {}; this.names = []; this.settings = []; this.dirH = {};
    for (var i = 0; i < 160; i++) { var b = new Uint8Array(327); b[0] = 0x1E; b[1] = i & 255; b[2] = i >> 8; for (var c = 0; c < 16; c++) { var o = 199 + c * 4; b[o] = b[o + 1] = b[o + 2] = b[o + 3] = 255; } this.pads.push(b); }
    for (var p = 0; p < 16; p++) this.names[p] = 'PROJECT_' + (p + 1);
    for (var w = 0; w < 28; w++) this.settings[w] = 0;
    for (var bk = 0; bk < 10; bk++) this.settings[12 + bk] = (9000 << 1);
    this.settings[0] = 9000;
    this.dec = new T.Decoder(); this.kind = 'simulada';
    this.write = function (u8) { self.dec.push(u8); var m; while ((m = self.dec.next())) self.handle(m); return Promise.resolve(); };
    this.close = function () { self.log.push('close'); return Promise.resolve(); };
  }
  Sim.prototype.out = function (ch, payload, short) {
    var self = this, T = this.T, msg = short ? T.msgShort(ch, payload) : T.msgLong(ch, payload);
    msg[1] = 0xE0; msg[2] = 0x60;
    setTimeout(function () { for (var i = 0; i < msg.length; i += 61) if (self.onData) self.onData(msg.slice(i, i + 61)); }, 0);
  };
  Sim.prototype.addFile = function (path, u8) {
    this.fs[path] = u8;
    var parts = path.split('/'); for (var i = parts.length - 1; i > 1; i--) { var d = parts.slice(0, i).join('/'); if (d.length > 1 && d !== '/SP404REMOTE/' && d !== '/SP404REMOTE//') this.dirs.add(d); }
  };
  /* Carga los pads de un PADCONF.BIN (big-endian) como estado vivo (little-endian en el bloque 1E) */
  /* golpe de pad en la SP: lo elige, empieza a sonar y (con sesión abierta) manda 7D sin que se lo pidan */
  Sim.prototype.hit = function (bank, pad, push) {
    this.selBank = bank; this.selPad = pad; this.hitAt = Date.now();
    if (push !== false) { var a = new Uint8Array(147); a[0] = 0x7D; a[1] = this.project; this.out(5, a); }
  };
  Sim.prototype.reloadProject = function () {
    var f = this.fs['/SP404REMOTE///' + root.TP.sp404.projPath(this.project + 1) + '/PADCONF.BIN'];
    for (var i = 0; i < 160; i++) { this.pads[i].fill(0, 3, 199); }
    for (var w = 0; w < 28; w++) this.settings[w] = 0;
    for (var bk = 0; bk < 10; bk++) this.settings[12 + bk] = (9000 << 1);
    this.settings[0] = 9000;
    if (f && f.length >= 0x6C00) this.loadPadconf(f);
  };
  Sim.prototype.loadPadconf = function (u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (var w = 0; w < 28; w++) this.settings[w] = dv.getUint32(0x10 + w * 4, false);
    for (var i = 0; i < 160; i++) {
      var b = this.pads[i], bd = new DataView(b.buffer);
      for (var k = 0; k < 43; k++) bd.setUint32(3 + k * 4, dv.getUint32(0xA0 + i * 172 + k * 4, false), true);
      for (var n = 0; n < 24; n++) b[175 + n] = u8[0x6C20 + i * 24 + n] || 0;
    }
    var nm = ''; for (var j = 0x80; j < 0xA0 && u8[j]; j++) nm += String.fromCharCode(u8[j]); this.names[this.project] = nm.trim() || this.names[this.project];
  };
  function norm(p) { return p.replace(/\/+$/, ''); }
  Sim.prototype.children = function (dir) {
    dir = norm(dir); var out = {}, pre = dir + '/', internal = dir.indexOf('/SP404REMOTE') === 0;
    if (dir === '/SP404REMOTE') pre = '/SP404REMOTE///';
    var self = this;
    Object.keys(this.fs).concat(Array.from(this.dirs)).forEach(function (k) {
      if (k.indexOf(pre) !== 0 || k === pre) return;
      if (!internal && k.indexOf('/SP404REMOTE') === 0) return;
      var rest = k.slice(pre.length), name = rest.split('/')[0]; if (!name) return;
      var isDir = rest.indexOf('/') >= 0 || self.dirs.has(pre + name);
      if (!(name in out) || isDir) out[name] = isDir;
    });
    return out;
  };
  Sim.prototype.handle = function (m) {
    var p = m.p, T = this.T, self = this;
    if (m.ch === 5) {
      var c = p[0]; this.log.push('c5 ' + c.toString(16));
      if (c === 0xFE) {
        var s = new Uint8Array(19); s[0] = 0x7E; s[1] = this.project;
        s[3] = this.selBank == null ? 1 : this.selBank; s[5] = this.selPad == null ? 2 : this.selPad; s[12] = this.mode || 0;
        var pos = this.hitAt == null ? 0xFFFFFFFF : 512 + Math.round((Date.now() - this.hitAt) * 48);
        if (this.hitAt != null && Date.now() - this.hitAt > 1500) pos = 0xFFFFFFFF;
        s.set(le32(pos), 8); return this.out(5, s);
      }
      if (c === 0xFD) {
        var a = new Uint8Array(147); a[0] = 0x7D; a[1] = p[1];
        for (var w = 0; w < 28; w++) a.set(le32(this.settings[w]), 3 + w * 4);
        var nm = this.names[p[1]] || ''; for (var i = 0; i < nm.length && i < 32; i++) a[115 + i] = nm.charCodeAt(i);
        this.out(5, a);
        for (var k = 0; k < 16; k++) { var n = this.names[k]; this.out(5, [0x35, k].concat(n.split('').map(function (x) { return x.charCodeAt(0); }))); }
        return;
      }
      if (c === 0x9E) { var pad = p[1] | p[2] << 8;
        // la SP tarda en cargar un proyecto tras cambiar: mientras, los pads salen vacíos (loadDelay ms; informe del 04-12 21:30)
        if (this.loadingUntil && Date.now() < this.loadingUntil) { var e9 = this.pads[pad].slice(); for (var z = 3; z < 3 + 43 * 4 && z < e9.length; z++) e9[z] = 0; this.emptyReads = (this.emptyReads || 0) + 1; return this.out(5, e9); }
        return this.out(5, this.pads[pad]); }
      if (c === 0x1E) { var pd = p[1] | p[2] << 8; this.pads[pd].set(p.slice(0, 199)); return this.out(5, p.slice(0, 199)); }
      if (c === 0x01) {
        var tg = p[3] | p[4] << 8, v = (p[5] | p[6] << 8 | p[7] << 16 | p[8] << 24); this.params[p[1].toString(16) + '@' + tg] = v;
        if (tg < 160 && p[1] >= 0x66 && p[1] <= 0x8C) { var at = 3 + (p[1] - 0x66) * 4; this.pads[tg].set(le32(v), at); }
        if (tg === 0xFFFF && p[1] === 0x0A) this.settings[0] = ((this.settings[0] & ~0xFFFF) | (v & 0xFFFF)) >>> 0;
        if (tg === 0xFFFF && p[1] === 0x0B) this.settings[0] = ((this.settings[0] & ~0x10000) | ((v & 1) << 16)) >>> 0;
        if (tg === 0xFFFF && p[1] >= 0x21 && p[1] <= 0x2A) { var bk2 = p[1] - 0x21; this.settings[12 + bk2] = ((v & 0xFFFF) << 1) | (this.settings[12 + bk2] & 1); }
        return this.out(5, p);
      }
      if (c === 0x35) {                            // nombre: siempre el del proyecto actual (como la SP real)
        var nm35 = String.fromCharCode.apply(null, Array.prototype.slice.call(p, 2)); this.names[this.project] = nm35;
        var pc35 = this.fs['/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_' + String(this.project + 1).padStart(2, '0') + '/PADCONF.BIN'];
        if (pc35) for (var q35 = 0; q35 < 32; q35++) pc35[0x80 + q35] = q35 < nm35.length ? nm35.charCodeAt(q35) : 0x20;
        this.log.push('NOMBRE ' + (this.project + 1) + ' ' + nm35); return this.out(5, p);
      }
      if (c === 0x02) { var pp2 = p[1] | p[2] << 8; this.pads[pp2].fill(0, 175, 199); for (var q = 3; q < p.length && q < 26; q++) this.pads[pp2][175 + q - 3] = p[q]; return this.out(5, p); }
      if (c === 0x91) { var dp = p[1] | p[2] << 8; if (p[3] === 0) { this.pads[dp].fill(0, 3, 199); delete this.fs['/SP404REMOTE///' + root.TP.sp404.smpPath(this.project + 1, dp)]; } this.out(5, [0x11, 0], true); return; }
      if (c === 0x98) return this.out(5, [0x18, 0], true);
      if (c === 0xA3) return this.out(5, [0x23, 0], true);
      if (c === 0x95) {
        var src = p[1] | p[2] << 8, dst = p[3] | p[4] << 8, md = p[5], A = this.pads[src].slice(3, 199), B = this.pads[dst].slice(3, 199);
        this.pads[dst].set(A, 3); if (md === 1) this.pads[src].set(B, 3); else this.pads[src].fill(0, 3, 199);
        var sp4 = root.TP.sp404, fa = '/SP404REMOTE///' + sp4.smpPath(this.project + 1, src), fb = '/SP404REMOTE///' + sp4.smpPath(this.project + 1, dst), da = this.fs[fa], db = this.fs[fb];
        if (da) this.fs[fb] = da; else delete this.fs[fb];
        if (md === 1 && db) this.fs[fa] = db; else delete this.fs[fa];
        this.out(5, [0x15, 0], true); this.out(5, [0x1A, this.project, 0], true); return;
      }
      if (c === 0x9D) return this.out(5, [0x1D, 0], true);
      // proyecto: cambiar (9A), borrar para importar (92), recargar (B1)
      // patrones sueltos como la app de Roland 4.05: AB estado, AC cargar los PTN escritos, AF borrar (26.12.26)
      if (c === 0xAB) { var pn = p[1] | p[2] << 8, pf = '/SP404REMOTE///' + root.TP.sp404.projPath(this.project + 1) + '/PTN/PTN' + String(pn + 1).padStart(5, '0') + '.BIN'; return this.out(5, [0x2B, p[1], p[2], this.fs[pf] ? 1 : 0], true); }
      if (c === 0xAC) { this.log.push('CARGA PTN'); return this.out(5, [0x2C, this.acFail ? 7 : 0], true); }
      if (c === 0xAF) { var dn = p[1] | p[2] << 8, df = '/SP404REMOTE///' + root.TP.sp404.projPath(this.project + 1) + '/PTN/PTN' + String(dn + 1).padStart(5, '0') + '.BIN'; delete this.fs[df]; this.log.push('BORRA PTN ' + (dn + 1)); return this.out(5, [0x2F, 0], true); }
      if (c === 0x9A) { this.project = p[1]; this.reloadProject(); if (this.loadDelay) this.loadingUntil = Date.now() + this.loadDelay; this.out(5, [0x1A, 0], true); return; }
      if (c === 0x92) {
        var pre = '/SP404REMOTE///' + root.TP.sp404.projPath(this.project + 1) + '/';
        Object.keys(this.fs).forEach(function (k) { if (k.indexOf(pre) === 0) delete self.fs[k]; });
        this.log.push('BORRADO ' + (this.project + 1)); this.reloadProject();
        this.out(5, [0x12, 0], true); this.out(5, [0x1A, this.project, 0], true); return;
      }
      if (c === 0xB1) { this.out(5, [0x31, 0], true); setTimeout(function () { self.reloadProject(); self.log.push('RECARGADO ' + (p[1] + 1)); self.out(5, [0x2C, 0, 0, 0, 0], true); }, 60); return; }
      if (c === 0x9F) { var pp = p[1] | p[2] << 8, f = this.fs['/SP404REMOTE///' + root.TP.sp404.smpPath(this.project + 1, pp)]; var sz = this.pads[pp][3] | this.pads[pp][4] << 8 | this.pads[pp][5] << 16 | this.pads[pp][6] << 24; return this.out(5, [0x1F, p[1], p[2], f && f.length === sz ? 0 : 5], true); }
      if (c === 0x8E) return this.out(5, [0x0E, p[1], p[2], 0], true);
      if (c === 0x8F) return this.out(5, [0x0F, p[1], p[2], 0], true);
      return;   // FB, FC, 3A: sin respuesta
    }
    if (m.ch === 6) {
      var op = p[4], first = T.unsept(p, 5), second = T.unsept(p, 10), tail = p.slice(15, p.length - 1);
      function path(off) { var s = ''; for (var i = off || 0; i < tail.length && tail[i]; i++) s += String.fromCharCode(tail[i]); return s; }
      function st(r, e) { var o = [0xF0, 0x41, 0x7A, 0x7A]; o = o.concat(Array.from(T.sept(r)), Array.from(T.sept(e == null ? 0 : e)), [0xF7]); self.out(6, new Uint8Array(o)); }
      function data(h, d, last) { var o = new Uint8Array(15 + d.length); o.set([0xF0, 0x41, 0x7A, 0x02]); o.set(T.sept(h), 4); o.set(T.sept(d.length, last ? 0x40 : 0), 9); o.set(d, 14); o[o.length - 1] = 0xF7; self.out(6, o); }
      this.log.push('f ' + op.toString(16) + ([0, 0x0A, 0x12, 0x0C, 0x09, 0x0B].indexOf(op) >= 0 ? ' ' + path() : ''));
      if (op === 0x00) { var pa = path(); if (first.i === 0 && !this.fs[pa]) return st(-1, 2); if (first.i === 0x602) this.addFile(pa, new Uint8Array(0)); var h = this.nextH++; this.handles[h] = { path: pa, pos: 0, batch: 0 }; return st(h, 2); }
      // la SP cierra sola un archivo tras ~2,2 s sin mensajes (SparkyMK2); handleIdle = ms para simularlo
      if (this.handleIdle && (op === 0x03 || op === 0x04 || op === 0x06 || op === 0x07)) {
        var hx = this.handles[first.i]; if (hx && Date.now() - (hx.used || 0) > this.handleIdle && hx.used) { delete this.handles[first.i]; this.idleClosed = (this.idleClosed || 0) + 1; }
        if (!this.handles[first.i]) return op === 0x04 ? st(-1, 9) : st(-1, 9);
        this.handles[first.i].used = Date.now();
      }
      if (op === 0x00 && this.handleIdle) { var pa0 = path(); if (!(first.i === 0 && !this.fs[pa0])) { var h0 = this.nextH++; this.handles[h0] = { path: pa0, pos: 0, batch: 0, used: Date.now() }; if (first.i === 0x602) this.addFile(pa0, new Uint8Array(0)); return st(h0, 2); } }
      if (op === 0x03) { delete this.handles[first.i]; return st(0); }
      if (op === 0x07) { this.handles[first.i].pos = second.u; return st(second.u); }
      if (op === 0x06) {
        if (this.failWrites != null && --this.failWrites < 0) { this.failWrites = null; return st(-1, 4); }
        var hd = this.handles[first.i], d = tail.slice(0, second.u), f = this.fs[hd.path], end = hd.pos + d.length;
        if (f.length < end) { var nf = new Uint8Array(end); nf.set(f); f = nf; } f.set(d, hd.pos); this.fs[hd.path] = f; hd.pos = end; hd.batch += d.length;
        if (second.last) { var b = hd.batch; hd.batch = 0; st(b); } return;
      }
      if (op === 0x0A) { var pt = path(), had = !!this.fs[pt]; delete this.fs[pt]; return st(had ? 0 : -1, had ? 0 : 2); }
      if (op === 0x12) { var sp = norm(path()); if (this.fs[sp]) return data(0, new Uint8Array(le32(0x81FF).concat(le32(this.fs[sp].length))), true); if (this.dirs.has(sp)) return data(0, new Uint8Array(le32(0x41FF).concat(le32(0))), true); return st(-1, 2); }
      if (op === 0x04) {
        var hh = this.handles[first.i], fl = this.fs[hh.path], want = second.u, part = fl.slice(hh.pos, hh.pos + want); hh.pos += part.length;
        if (!part.length) return data(first.i, new Uint8Array(0), true);
        for (var q = 0; q < part.length; q += 0x5000) {
          var pl = part.slice(q, q + 0x5000);
          // como el Mac (informes del 04-12): se pierden mensajes enteros cuando la SP manda varios seguidos (lossEvery);
          // con lossSingle también los sueltos de lossMin bytes o más
          if (this.lossEvery && pl.length >= (this.lossMin || 0) && (part.length > 0x5000 || this.lossSingle) && (this.fmsg = (this.fmsg || 0) + 1) % this.lossEvery === 0) { this.lost = (this.lost || 0) + 1; continue; }
          data(first.i, pl, q + 0x5000 >= part.length);
        }
        return;
      }
      if (op === 0x0C) { var dir = path(), ch = this.children(dir), names = ['.', '..'].concat(Object.keys(ch).sort()); var dh = this.nextH++; this.dirH[dh] = { list: names.map(function (n) { return [n, n === '.' || n === '..' || ch[n]]; }), i: 0 }; return st(dh, 8); }
      if (op === 0x0E) {
        var D = this.dirH[first.i]; if (!D || D.i >= D.list.length) return st(-1, 0);
        var e = D.list[D.i++], nb = e[0].split('').map(function (x) { return x.charCodeAt(0); });
        return data(0, new Uint8Array([0, 0, 0, 0, nb.length, e[1] ? 4 : 8].concat(nb, [0])), true);
      }
      if (op === 0x0D) { delete this.dirH[first.i]; return st(0); }
      if (op === 0x09) { var md2 = norm(path()); if (this.dirs.has(md2) || this.fs[md2]) return st(-1, 17); this.dirs.add(md2); return st(0); }
      if (op === 0x0B) { var rd = norm(path()); if (Object.keys(this.children(rd)).length) return st(-1, 17); this.dirs.delete(rd); return st(0); }
      if (op === 0x17) { var from = path(0), to = path(200); if (this.fs[from]) { this.fs[to] = this.fs[from]; delete this.fs[from]; return st(0); } if (this.dirs.has(from)) { this.dirs.delete(from); this.dirs.add(to); return st(0); } return st(-1, 2); }
      if (op === 0x18) return st(14000000);
      return st(-1, 22);
    }
  };
  root.Sim404 = Sim;
  /* SHUsb falso (como el del APK) que conecta con la SP simulada; window.__simInit(sim) para llenarla antes de abrir */
  root.installFakeShUsb = function (setup) {
    var sim = null;
    function b64e(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
    function b64d(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
    root.SHUsb = {
      list: function () { return '[{"vid":1410,"pid":743,"name":"SP-404MKII"}]'; },
      open: function () { setTimeout(function () { sim = root.__sim = new Sim({ project: 2 }); if (setup) setup(sim); sim.onData = function (u8) { root.__shUsbEv('data', b64e(u8)); }; root.__shUsbEv('open', 'ok'); }, 10); },
      write: function (s) { sim.write(b64d(s)); return true; },
      close: function () { setTimeout(function () { root.__shUsbEv('closed', 'Desconectado.'); }, 0); },
      isOpen: function () { return !!sim; }
    };
  };
  /* Puerto Web Serial falso (como el del ordenador) con la SP simulada. sim.breakNext = n: tras n bytes enviados a la app, la lectura
     falla con BreakError (como la SP real al cambiar de proyecto); el puerto sigue abierto y port.readable es un flujo nuevo. */
  /* Programa de Mac 26.12.24: shDesktop.spSerial falso (el proceso principal lee el puerto). opts.none = sin puertos */
  root.installFakeNative = function (setup, opts) {
    opts = opts || {}; var sim = null, ids = 0, open = {};
    root.shDesktop = root.shDesktop || {};
    root.shDesktop.spSerial = {
      list: function () { return Promise.resolve(opts.none ? [] : [{ path: '/dev/cu.usbmodemSP4041', sp: true, name: 'SP-404MKII' }, { path: '/dev/cu.usbmodemOTRO', sp: false, name: 'otro' }]); },
      open: function (path, onData, onClosed) {
        root.__nativeOpened = path;
        sim = root.__sim = new Sim({ project: 2 }); if (setup) setup(sim);
        var id = 'sp' + (++ids); open[id] = { onData: onData, onClosed: onClosed };
        sim.onData = function (u8) { if (open[id]) { var ck = sim.chunk || u8.length || 1; for (var o = 0; o < u8.length; o += ck) open[id].onData(new Uint8Array(u8.subarray(o, o + ck))); } };
        return Promise.resolve({ id: id, path: path });
      },
      write: function (id, u8) { if (!open[id]) return Promise.reject(new Error('cerrado')); sim.write(new Uint8Array(u8)); return Promise.resolve(true); },
      close: function (id) { delete open[id]; return Promise.resolve(true); }
    };
  };
  root.installFakeSerial = function (setup) {
    var sim = null, ctrl = null, readable = null;
    function mk() {
      readable = new ReadableStream({ start: function (c) { ctrl = c; } });
      return readable;
    }
    var port = {
      getInfo: function () { return { usbVendorId: 0x0582, usbProductId: 0x02E7 }; },
      open: function () { sim = root.__sim = new Sim({ project: 2 }); if (setup) setup(sim); mk();
        sim.onData = function (u8) {
          if (sim.breakNext != null) {
            if (u8.length > sim.breakNext) {
              var head = u8.subarray(0, sim.breakNext); sim.breakNext = null; sim.breaks = (sim.breaks || 0) + 1;
              if (head.length) ctrl.enqueue(new Uint8Array(head));
              var e = new Error('Break received'); e.name = 'BreakError'; var old = ctrl; mk(); old.error(e);   // lo que quedaba se pierde
              return;
            }
            sim.breakNext -= u8.length;
          }
          if (sim.dropAt != null) {                // se pierden bytes una vez (como un desbordamiento sin aviso)
            if (u8.length > sim.dropAt) { var at = sim.dropAt, n = Math.min(100, u8.length - at), keep = new Uint8Array(u8.length - n); keep.set(u8.subarray(0, at)); keep.set(u8.subarray(at + n), at); u8 = keep; sim.dropAt = null; sim.drops = (sim.drops || 0) + 1; }
            else sim.dropAt -= u8.length;
          }
          var ck = sim.chunk || u8.length || 1;    // el Mac entrega trozos pequeños (64 B)
          for (var o = 0; o < u8.length; o += ck) ctrl.enqueue(new Uint8Array(u8.subarray(o, o + ck)));
        };
        return Promise.resolve(); },
      setSignals: function () { return Promise.resolve(); },
      get readable() { return readable; },
      writable: new WritableStream({ write: function (u8) { sim.write(new Uint8Array(u8)); } }),
      close: function () { return Promise.resolve(); }
    };
    Object.defineProperty(root.navigator, 'serial', { configurable: true, value: { getPorts: function () { return Promise.resolve([port]); }, requestPort: function () { return Promise.resolve(port); } } });
  };
})(typeof window !== 'undefined' ? window : globalThis);
