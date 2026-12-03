/* SP Live Head — la SP-404MK2 por USB: conectar, ver sus 16 proyectos, abrir uno en la app, copia de seguridad,
 * gestor de archivos (memoria interna y tarjeta SD) y enviar/traer pads.
 * Transporte: APK de SampledHead (window.SHUsb), Web Serial (Chrome/Edge y programa SampledHead de escritorio) o WebUSB.
 * Prioridad (decisión del usuario): la gestión de proyectos y archivos manda sobre el MIDI. El MIDI va por la otra interfaz
 * USB de la SP (audio/MIDI 0582:0281), así que pueden convivir donde el sistema permita las dos (ver midi.js).
 */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var V = SPL.dev = { d: null, st: null, info: null, kind: '' };
  var S4 = function () { return window.TP && window.TP.sp404; };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function fmtSize(n) { return n == null ? '' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B'; }
  var listeners = [];
  V.onChange = function (fn) { listeners.push(fn); };
  function changed() { listeners.forEach(function (f) { try { f(V); } catch (e) { console.warn(e); } }); }

  V.available = function () { var s = S4(); return s ? s.available() : ''; };
  V.connected = function () { return !!(V.d && !V.d.closed); };

  V.connect = async function () {
    if (V.connected()) return V.d;
    var s = S4(); if (!s) throw new Error('Falta el módulo de conexión con la SP');
    SPL.step('Conectando con la SP-404MK2 por USB');
    var d = await s.connect(function (m) { console.log('[SP] ' + m); });
    V.d = d; V.kind = d.kind || '';
    d.onLost = function (why) { SPL.toast('SP-404MK2: ' + why, 'warn'); V.d = null; changed(); };
    d.onStatus = function (st) { var old = V.st; V.st = st; follow(st, false); if (!old || old.project !== st.project) refreshInfo(); else if (!old || old.bank !== st.bank || old.pad !== st.pad) changed(); };
    d.onPush = function () {                     // golpe de pad en la SP: se pregunta ya cuál
      if (d.busy) return;
      d.op(d.status.bind(d)).then(function (st) { V.st = st; follow(st, true); }).catch(function () { });
    };
    clearInterval(V.fast);
    V.fast = setInterval(function () {           // sondeo rápido mientras se sigue a la SP (la app oficial: cada 500 ms)
      if (!V.follow.on || !V.connected() || d.busy || Date.now() - d.lastSent < 140) return;
      d.op(d.status.bind(d)).then(function (st) { d.onStatus(st); }).catch(function () { });
    }, 160);
    V.st = await d.op(d.status.bind(d));
    await refreshInfo();
    SPL.step('SP conectada (' + V.kind + '), proyecto ' + (V.st.project + 1));
    return d;
  };
  /* ---- Seguir a la SP, como la app de Roland: el pad que tocas (o eliges) en la SP se elige en la app ---- */
  V.follow = { on: true, sound: false };
  try { var fs = JSON.parse(localStorage.getItem('splive.follow') || 'null'); if (fs) { V.follow.on = fs.on !== false; V.follow.sound = !!fs.sound; } } catch (e) { }
  V.saveFollow = function () { try { localStorage.setItem('splive.follow', JSON.stringify(V.follow)); } catch (e) { } };
  var fl = { id: null, pos: 0xFFFFFFFF, hitAt: 0, raw: '' };
  V.onFollow = null;                              // lo pone la interfaz: function (id, hit, st)
  V.statusText = function () { return fl.raw; };
  function follow(st, pushed) {
    if (!st || st.bank == null) return;
    // bytes del estado sin la posición (8–11): si cambian se anota en el informe, para descifrar lo que falta (¿modo patrón?)
    var raw = (st.raw || []).map(function (b, i) { return i >= 8 && i <= 11 ? '..' : ('0' + b.toString(16)).slice(-2); }).join(' ');
    if (raw && raw !== fl.raw) SPL.step('SP estado: ' + raw);
    fl.raw = raw;
    if (st.menu || st.bank > 9 || st.pad > 15) { fl.pos = st.pos; return; }
    var id = M.BANKS[st.bank] + ('0' + (st.pad + 1)).slice(-2), now = Date.now();
    var none = st.pos === 0xFFFFFFFF, prevNone = fl.pos === 0xFFFFFFFF, P = SPL.state.P, pad = P && P.padById[id];
    var restart = !none && (prevNone || id !== fl.id || (pad && pad.reverse ? st.pos > fl.pos + 4800 : st.pos + 4800 < fl.pos));
    var hit = pushed || (restart && now - fl.hitAt > 250);
    var sel = id !== fl.id;
    fl.id = id; fl.pos = st.pos;
    if (hit) fl.hitAt = now;
    if ((hit || sel) && V.follow.on && V.onFollow) V.onFollow(id, hit, st);
  }

  async function refreshInfo() { try { V.info = await V.d.projectInfo(V.st.project); } catch (e) { console.warn('[SP] ajustes', e); } changed(); }
  V.disconnect = async function () { clearInterval(V.fast); var d = V.d; V.d = null; changed(); if (d) await d.close().catch(function () { }); };

  /* Abre el proyecto N (1–16) de la SP en la app. Si es el proyecto actual de la SP, los ajustes de los pads se leen en vivo. */
  V.openProject = async function (n, onProg) {
    var d = V.d; if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    var base = S4().projPath(n), prog = onProg || function () { };
    prog(0, 'Leyendo la lista de archivos…');
    var files = await d.walk(base);
    if (!files.some(function (f) { return /\/PADCONF\.BIN$/i.test(f.path); })) throw new Error('El proyecto ' + n + ' está vacío en la SP (no tiene PADCONF.BIN).');
    var cache = {}, done = 0, total = 0;
    files.forEach(function (f) { total += f.size || 0; });
    var list = files.map(function (f) {
      return { path: f.path.slice(base.length + 1), size: f.size, read: async function () {
        if (cache[f.path]) return cache[f.path];
        var u = await d.readFile(f.path, function (a) { prog(Math.min(0.99, (done + a) / Math.max(1, total)), 'Bajando ' + f.path.split('/').pop() + '…'); });
        done += u.length; cache[f.path] = u; return u;
      } };
    });
    var src = SPL.sp.makeSource(list);
    var opts = { name: (V.info && V.info.names && V.info.names[n - 1]) || ('PROJECT_' + n) };
    if (V.st && V.st.project === n - 1) {
      prog(0.01, 'Leyendo los pads tal como están en la SP…');
      var live = await d.livePads(function (i) { if (i % 16 === 15) prog(0.01, 'Leyendo pads… ' + (i + 1) + '/160'); });
      opts.live = { words: live.words, names: live.names, tempos: V.info ? V.info.tempos : null };
    }
    opts.onProgress = function (i, n2, id) { prog(Math.min(0.99, done / Math.max(1, total)), 'Muestra ' + id + ' (' + (i + 1) + '/' + n2 + ')'); };
    var P = await SPL.sp.decode(src, opts);
    P.fromDevice = { project: n };
    prog(1, 'Listo');
    return P;
  };

  /* Copia de seguridad de una carpeta (proyecto entero) → zip */
  V.backupFolder = async function (path, onProg) {
    var d = V.d, files = await d.walk(path), z = new JSZip(), total = 0, done = 0;
    files.forEach(function (f) { total += f.size || 0; });
    for (var i = 0; i < files.length; i++) {
      var f = files[i], u = await d.readFile(f.path, function (a) { if (onProg) onProg((done + a) / Math.max(1, total), f.path.split('/').pop()); });
      done += u.length;
      z.file(f.path.slice(path.replace(/\/[^\/]*$/, '').length).replace(/^\//, ''), u);
    }
    return z.generateAsync({ type: 'blob', compression: 'STORE' });
  };

  // ---------- pads: app ⇄ SP ----------
  async function to48k(pad) {
    if (!pad.buf) await SPL.audio.preparePad(null, pad);
    var b = pad.buf, L, R;
    if (b.sampleRate === 48000) { L = b.getChannelData(0); R = b.numberOfChannels > 1 ? b.getChannelData(1) : L; return { L: L, R: R, frames: b.length, ratio: 1 }; }
    var n = Math.max(1, Math.round(b.length * 48000 / b.sampleRate)), off = new OfflineAudioContext(2, n, 48000), src = off.createBufferSource();
    src.buffer = b; src.connect(off.destination); src.start(0);
    var r = await off.startRendering();
    return { L: r.getChannelData(0), R: r.getChannelData(1), frames: r.length, ratio: 48000 / b.sampleRate };
  }
  V.padIndex = function (id) { return M.BANKS.indexOf(id[0]) * 16 + Number(id.slice(1)) - 1; };
  V.padParams = function (pad, ratio, frames) {
    ratio = ratio || 1;
    var s = Math.round(pad.start * ratio), e = Math.min(frames, Math.round(pad.end * ratio)), lt = Math.round(pad.loopTop * ratio);
    return { start: s, end: e, loopTop: Math.max(s, Math.min(e - 1, lt)), level: pad.level, gate: pad.gate ? 1 : 0, loop: pad.loop ? 1 : 0,
      flags: (!pad.gate && !pad.loop) ? 32 : 0, playMode: pad.reverse ? 1 : 0, balance: 64 + (pad.pan || 0), mute: pad.mute || 0 };
  };
  V.toneParams = function (pad) {      // tono según Vinyl (ver M.pitchFromSp)
    if (pad.vinyl === false) return { pitch: Math.max(-12, Math.min(12, pad.pitch | 0)), fine: Math.max(-100, Math.min(100, pad.fine | 0)) };
    var sp = M.spSpeed(pad), c = Math.max(M.SPEED_MIN, Math.min(M.SPEED_MAX, sp));
    if (c !== sp) SPL.toast('Pad ' + pad.id + ': con Vinyl la SP llega de −12 a +7 semitonos; se envía ' + (12 * Math.log2(c / 10000)).toFixed(2), 'warn');
    return { speed: c };
  };
  /* Envía la muestra y los ajustes de un pad de la app al MISMO pad del proyecto actual de la SP (lo sustituye) */
  V.sendPad = async function (pad, toId, onProg) {
    var d = V.d; if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    var idx = V.padIndex(toId || pad.id), bank = Math.floor(idx / 16);
    if (V.info && V.info.protected && V.info.protected[bank]) throw new Error('El banco ' + M.BANKS[bank] + ' está protegido en la SP.');
    var a = await to48k(pad), smp = S4().smpFromFloat(a.L, a.R);
    await d.importSmp(idx, smp, pad.name || pad.id, {}, onProg);
    await d.setPadParams(idx, Object.assign(V.padParams(pad, a.ratio, a.frames), V.toneParams(pad)));
    SPL.step('Pad ' + pad.id + ' enviado a la SP (' + (toId || pad.id) + ')');
  };
  /* Trae un pad del proyecto actual de la SP al pad de la app */
  V.fetchPad = async function (P, id, onProg) {
    var d = V.d, idx = V.padIndex(id);
    var block = await d.op(function () { return d.padBlock(idx); });
    if (!block.has) throw new Error('El pad ' + id + ' está vacío en la SP');
    var smp = await d.readPad(idx, onProg), cv = SPL.sp.smpToWav(smp), w = [];
    for (var k = 0; k < 43; k++) w.push((block.raw[3 + k * 4] | block.raw[4 + k * 4] << 8 | block.raw[5 + k * 4] << 16 | block.raw[6 + k * 4] << 24) >>> 0);
    var pad = P.padById[id] || M.newPad(P, id), bpf = 2 * cv.ch;
    function fr(b) { return Math.max(0, Math.min(cv.frames, Math.floor((b - 512) / bpf))); }
    pad.name = block.name || id; pad.data = cv.wav; pad.sr = cv.sr; pad.ch = cv.ch; pad.frames = cv.frames;
    pad.start = w[1] ? fr(w[1]) : 0; pad.end = w[2] ? fr(w[2]) : cv.frames; if (!(pad.end > pad.start)) { pad.start = 0; pad.end = cv.frames; }
    pad.loopTop = w[11] ? fr(w[11]) : pad.start; pad.level = w[3] > 0 && w[3] <= 127 ? w[3] : 127;
    pad.gate = w[4] === 1; pad.loop = w[5] === 0x7FFFFFFF; pad.reverse = w[15] === 1 || w[15] === 3;
    var tn = M.pitchFromSp(w); pad.pitch = tn.pitch; pad.fine = tn.fine; pad.vinyl = tn.vinyl; pad.mute = w[7] <= 10 ? w[7] : 0;
    pad.pan = (w[18] >= 13 && w[18] <= 115) ? Math.max(-50, Math.min(50, w[18] - 64)) : 0;
    pad.wav = id + '_' + M.cleanName(pad.name) + '.wav'; pad.buf = null; pad.revBuf = null; pad.bufErr = null;
    M.tracks(P);
    return pad;
  };

  // ---------- ventana «SP-404MK2 por USB» ----------
  V.dialog = function (ui) {
    var wrap = el('div', 'devbox'), m;
    var head = el('div', 'devhead'), body = el('div');
    wrap.appendChild(head); wrap.appendChild(body);
    var tab = 'proj', vol = 'int', path = '', prog = el('div', 'progress'), bar = el('div'), msg = el('p', 'note');
    prog.appendChild(bar); prog.hidden = true;
    function busy(f, t) { prog.hidden = f == null; bar.style.width = Math.round((f || 0) * 100) + '%'; if (t != null) msg.textContent = t; }
    function paintHead() {
      head.innerHTML = '';
      var av = V.available();
      if (!V.connected()) {
        head.appendChild(el('p', null, av ? 'Conecta la SP-404MK2 con un cable USB de datos, enciéndela y pulsa «Conectar». Cierra antes la app de Roland si está abierta.'
          : 'Este navegador no puede usar el USB. Usa la app SampledHead de Android, el programa SampledHead de Windows/Mac, o Chrome/Edge en el ordenador.'));
        var b = el('button', 'primary', '🔌 Conectar'); b.disabled = !av;
        b.onclick = async function () { b.disabled = true; busy(0.05, 'Conectando…'); try { await V.connect(); busy(null, ''); paint(); } catch (e) { busy(null, ''); msg.textContent = e.message || String(e); b.disabled = false; SPL.step('USB: ' + (e.message || e)); } };
        head.appendChild(b);
        return;
      }
      var st = V.st || {}, nm = V.info && V.info.names ? V.info.names[st.project] : '';
      var p = el('div', 'devstat');
      p.appendChild(el('b', null, 'SP-404MK2 conectada'));
      p.appendChild(el('small', null, ' · proyecto actual ' + ((st.project | 0) + 1) + (nm ? ' «' + nm + '»' : '') + ' · ' + V.kind));
      head.appendChild(p);
      var tabs = el('div', 'seg');
      [['proj', 'Proyectos'], ['files', 'Archivos']].forEach(function (t) { var b = el('button', tab === t[0] ? 'on' : '', t[1]); b.onclick = function () { tab = t[0]; paint(); }; tabs.appendChild(b); });
      head.appendChild(tabs);
      var fw = el('div', 'devfollow');
      [['on', 'Seguir a la SP: el pad que tocas en la SP se elige aquí'], ['sound', 'Que suene también en la app']].forEach(function (o) {
        var l = el('label', 'chk'), c = el('input'); c.type = 'checkbox'; c.checked = !!V.follow[o[0]];
        c.onchange = function () { V.follow[o[0]] = c.checked; V.saveFollow(); };
        l.appendChild(c); l.appendChild(document.createTextNode(' ' + o[1])); fw.appendChild(l);
      });
      head.appendChild(fw);
      var dc = el('button', 'small', 'Desconectar'); dc.onclick = async function () { await V.disconnect(); paint(); };
      head.appendChild(dc);
    }
    function paintProjects() {
      var names = (V.info && V.info.names) || [], cur = V.st ? V.st.project : -1;
      var list = el('div', 'projlist');
      for (var i = 0; i < 16; i++) (function (i) {
        var it = el('div', 'projitem' + (i === cur ? ' cur' : '')), meta = el('div', 'meta');
        meta.appendChild(el('b', null, (i + 1) + ' · ' + (names[i] || 'PROJECT_' + (i + 1))));
        meta.appendChild(el('small', null, i === cur ? 'Proyecto abierto ahora en la SP (se leen los pads en vivo)' : 'Se lee de la memoria de la SP'));
        it.appendChild(meta);
        var op = el('button', 'primary', 'Abrir en la app');
        op.onclick = async function () {
          if (ui && ui.confirmDiscard && !ui.confirmDiscard()) return;
          op.disabled = true; busy(0, 'Abriendo el proyecto ' + (i + 1) + '…');
          try { var P = await V.openProject(i + 1, busy); busy(null, ''); m.close(); await ui.loadProject(P); }
          catch (e) { busy(null, ''); msg.textContent = e.message || String(e); SPL.fail(e, 'abrir proyecto de la SP por USB'); }
          op.disabled = false;
        };
        var bk = el('button', null, 'Copia (zip)');
        bk.onclick = async function () {
          bk.disabled = true; busy(0, 'Copiando…');
          try { var bl = await V.backupFolder(S4().projPath(i + 1), function (f, t) { busy(f, 'Copiando ' + t + '…'); }); SPL.downloadBlob(bl, 'SP404MK2_PROJECT_' + String(i + 1).padStart(2, '0') + '.zip'); busy(null, 'Copia descargada.'); }
          catch (e) { busy(null, ''); msg.textContent = e.message || String(e); }
          bk.disabled = false;
        };
        it.appendChild(op); it.appendChild(bk); list.appendChild(it);
      })(i);
      body.appendChild(list);
      body.appendChild(el('p', 'note', 'La copia (zip) guarda la carpeta del proyecto tal cual (PADCONF.BIN, PTN, SMPL, PICTURE): se puede abrir en la app y sirve de respaldo. La app no escribe proyectos enteros en la SP.'));
    }
    async function paintFiles() {
      var bar2 = el('div', 'row');
      var vs = el('div', 'seg');
      [['int', 'Memoria de la SP'], ['sd', 'Tarjeta SD']].forEach(function (t) { var b = el('button', vol === t[0] ? 'on' : '', t[1]); b.onclick = function () { vol = t[0]; path = ''; paint(); }; vs.appendChild(b); });
      bar2.appendChild(vs);
      var crumbs = el('div', 'crumbs'), parts = path ? path.split('/') : [];
      var r0 = el('button', 'link', vol === 'sd' ? 'SD:' : 'SP:'); r0.onclick = function () { path = ''; paint(); }; crumbs.appendChild(r0);
      parts.forEach(function (p, i) { crumbs.appendChild(document.createTextNode(' / ')); var b = el('button', 'link', p); b.onclick = function () { path = parts.slice(0, i + 1).join('/'); paint(); }; crumbs.appendChild(b); });
      body.appendChild(bar2); body.appendChild(crumbs);
      var acts = el('div', 'row');
      var up = el('button', null, '⬆ Subir archivos aquí'), mk = el('button', null, '＋ Carpeta'), fi = el('input'); fi.type = 'file'; fi.multiple = true; fi.hidden = true;
      acts.appendChild(up); acts.appendChild(mk); acts.appendChild(fi); body.appendChild(acts);
      var full = function (n) { var p = path ? path + '/' + n : n; return vol === 'sd' ? 'SD:' + p : p; };
      up.onclick = function () { fi.value = ''; fi.click(); };
      fi.onchange = async function () {
        var fs = Array.prototype.slice.call(fi.files);
        for (var i = 0; i < fs.length; i++) {
          var f = fs[i], dst = full(f.name);
          var ex = await V.d.exists(dst);
          if (ex && !confirm('«' + f.name + '» ya existe en la SP. ¿Sustituirlo?')) continue;
          busy(0, 'Subiendo ' + f.name + '…');
          try { await V.d.writeFile(dst, new Uint8Array(await f.arrayBuffer()), function (a, b) { busy(a / b, 'Subiendo ' + f.name + '…'); }); }
          catch (e) { msg.textContent = 'No se pudo subir ' + f.name + ': ' + (e.message || e); }
        }
        busy(null, ''); paint();
      };
      mk.onclick = async function () {
        var n = await ui.ask('Nombre de la carpeta nueva', ''); if (!n) return;
        try { await V.d.mkdir(full(n.replace(/[\\\/:*?"<>|]+/g, '_'))); } catch (e) { msg.textContent = e.message || String(e); }
        paint();
      };
      var list = el('div', 'filelist'); list.appendChild(el('p', 'note', 'Leyendo…')); body.appendChild(list);
      var root = vol === 'sd' ? 'SD:' + path : path, entries;
      try { entries = await V.d.listDir(root, true); } catch (e) { list.innerHTML = ''; list.appendChild(el('p', 'note', 'No se pudo leer: ' + (e.message || e))); return; }
      list.innerHTML = '';
      if (!entries.length) list.appendChild(el('p', 'note', 'Carpeta vacía.'));
      entries.forEach(function (e) {
        var row = el('div', 'fileitem'), nm = el('button', 'link fname', (e.dir ? '📁 ' : '📄 ') + e.name);
        if (e.dir) nm.onclick = function () { path = path ? path + '/' + e.name : e.name; paint(); };
        row.appendChild(nm); row.appendChild(el('small', null, e.dir ? '' : fmtSize(e.size)));
        if (!e.dir) {
          var dl = el('button', 'small', '⬇'); dl.title = 'Descargar';
          dl.onclick = async function () { busy(0, 'Bajando ' + e.name + '…'); try { var u = await V.d.readFile(full(e.name), function (a, b) { busy(a / b); }); SPL.downloadBlob(new Blob([u]), e.name); busy(null, ''); } catch (x) { busy(null, ''); msg.textContent = x.message || String(x); } };
          row.appendChild(dl);
          if (/\.(wav|aif|aiff|mp3|flac|smp)$/i.test(e.name) && ui && ui.loadIntoSelectedPad) {
            var lp = el('button', 'small', '→ pad'); lp.title = 'Cargar en el pad elegido de la app';
            lp.onclick = async function () { busy(0, 'Bajando ' + e.name + '…'); try { var u = await V.d.readFile(full(e.name), function (a, b) { busy(a / b); }); busy(null, ''); var data = /\.smp$/i.test(e.name) ? SPL.sp.smpToWav(u).wav : u; await ui.loadIntoSelectedPad(new File([data], e.name.replace(/\.smp$/i, '.wav'))); } catch (x) { busy(null, ''); msg.textContent = x.message || String(x); } };
            row.appendChild(lp);
          }
        }
        var rn = el('button', 'small', '✎'); rn.title = 'Renombrar';
        rn.onclick = async function () { var n = await ui.ask('Nuevo nombre', e.name); if (!n || n === e.name) return; try { await V.d.rename(full(e.name), full(n.replace(/[\\\/:*?"<>|]+/g, '_'))); } catch (x) { msg.textContent = x.message || String(x); } paint(); };
        var del = el('button', 'small danger', '🗑'), armed = false; del.title = 'Borrar';
        del.onclick = async function () {
          if (!armed) { armed = true; del.textContent = '¿Seguro?'; setTimeout(function () { armed = false; del.textContent = '🗑'; }, 3000); return; }
          try { if (e.dir) await V.d.rmdir(full(e.name)); else await V.d.removeFile(full(e.name)); } catch (x) { msg.textContent = (e.dir ? 'Solo se pueden borrar carpetas vacías. ' : '') + (x.message || x); }
          paint();
        };
        row.appendChild(rn); row.appendChild(del);
        list.appendChild(row);
      });
      body.appendChild(el('p', 'note', 'Memoria de la SP: proyectos y muestras (ROLAND/SP-404MKII/PROJECT_xx). Tarjeta SD: IMPORT (lo que subas aparece en el IMPORT de la SP), EXPORT y BKUP. Borrar no se puede deshacer.'));
    }
    function paint() {
      paintHead(); body.innerHTML = '';
      if (V.connected()) { if (tab === 'proj') paintProjects(); else paintFiles(); }
      body.appendChild(prog); body.appendChild(msg);
    }
    V.onChange(function () { if (document.body.contains(wrap)) paintHead(); });
    m = ui.modal('SP-404MK2 por USB', wrap, [{ label: 'Cerrar' }], 'wide');
    paint();
    return m;
  };
})();
