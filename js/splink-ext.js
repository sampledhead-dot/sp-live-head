/* SP Live Head — ampliación de sp404link.js (copiado de TonoPad, GPL-3.0) con lo que hace falta para ver y administrar
 * los proyectos y archivos de la SP-404MK2 por USB. Protocolo: SparkyMK2 docs/re (01-transport, 02-files, 03-parameters).
 *  Ficheros: opendir 0x0C · readdir 0x0E · closedir 0x0D · mkdir 0x09 · rmdir 0x0B · rename 0x17 · libre 0x18.
 *  Rutas: 'ROLAND/SP-404MKII/PROJECT_06/…' = memoria interna (/SP404REMOTE//) · 'SD:IMPORT/…' = tarjeta SD.
 *  Pads (canal 5): borrar 91 pad 00 00 · recortar 98 · normalizar A3 · nombre 02 · mover/intercambiar 95 · ajustes 01 id.
 */
(function (root) {
  'use strict';
  var S4 = root.TP && root.TP.sp404;
  if (!S4) return;
  var T = S4._test, D = T.Device.prototype, sept = T.sept, freq = T.freq, fpath = T.fpath;
  var PROJ_DIR = 'ROLAND/SP-404MKII';

  function u16(v) { return [v & 255, (v >> 8) & 255]; }
  function rd32(p, at) { return (p[at] | p[at + 1] << 8 | p[at + 2] << 16 | p[at + 3] << 24) >>> 0; }
  function asc(u8) { var s = ''; for (var i = 0; i < u8.length && u8[i]; i++) s += u8[i] < 128 ? String.fromCharCode(u8[i]) : '?'; return s; }
  function join(a, b) { return a ? (/[\/:]$/.test(a) ? a + b : a + '/' + b) : b; }
  S4.projPath = function (proj1) { return PROJ_DIR + '/PROJECT_' + ('0' + proj1).slice(-2); };
  S4.join = join;

  /* Estado completo (FE 66 00 → 7E, SparkyMK2 01-transport): 1 proyecto, 3 banco, 5 pad elegido,
     8–11 posición del pad que suena (FFFFFFFF = ninguno; vuelve a empezar con cada golpe), 12 modo (4 = menú). */
  D.status = function () {
    var self = this;
    return this.ctrl([0xFE, 0x66, 0x00], function (p) { return p[0] === 0x7E; }, 3000, 'estado').then(function (p) {
      self.state = { project: p[1], bank: p[3], pad: p[5], mode: p[12] || 0, menu: p[12] === 4,
        pos: p.length >= 12 ? rd32(p, 8) : 0xFFFFFFFF, raw: Array.prototype.slice.call(p, 0, 19), at: Date.now() };
      return self.state;
    });
  };
  /* Con una sesión abierta, cada golpe de pad en la SP hace que mande sola los ajustes del proyecto (7D): aviso inmediato */
  var _in = D._in;
  D._in = function (m) {
    var n = this.events.length;
    _in.call(this, m);
    if (this.events.length !== n || this.events.length >= 64) {
      if (m.ch === 5 && m.p[0] === 0x7D && this.onPush) { try { this.onPush(m); } catch (e) { console.warn(e); } }
    }
  };

  // ----- directorios -----
  D._listDir = async function (path) {
    var h = await this.fstatus(fpath(0x0C, 0, path), 'abrir carpeta ' + path);
    var out = [];
    try {
      for (var guard = 0; guard < 5000; guard++) {
        var r = await this.file(freq(0x0E, sept(h), sept(0), [0]), 5000, 'leer carpeta');
        if (!r.data) break;                                    // -1 = no hay más
        var d = r.data, n = d[4], kind = d[5], name = asc(d.subarray(6, 6 + n));
        if (name !== '.' && name !== '..') out.push({ name: name, dir: kind === 4 });
      }
    } finally {
      await this.file(freq(0x0D, sept(h), sept(0), [0]), 3000, 'cerrar carpeta').catch(function () { });   // la tarjeta ya la cierra sola
    }
    return out.sort(function (a, b) { return (b.dir - a.dir) || a.name.localeCompare(b.name); });
  };
  D.listDir = function (path, withSizes) {
    var self = this;
    return this.op(async function () {
      var l = await self._listDir(path);
      if (withSizes) for (var i = 0; i < l.length; i++) if (!l[i].dir) { var st = await self.stat(join(path, l[i].name)).catch(function () { return null; }); l[i].size = st ? st.size : null; }
      return l;
    });
  };
  D.exists = function (path) { var self = this; return this.op(function () { return self.stat(path).then(function (s) { return s; }).catch(function () { return null; }); }); };
  D.mkdir = function (path) { var self = this; return this.op(function () { return self.fstatus(fpath(0x09, 0, path), 'crear carpeta ' + path); }); };
  D.rmdir = function (path) { var self = this; return this.op(function () { return self.fstatus(fpath(0x0B, 0, path), 'borrar carpeta ' + path); }); };
  D.removeFile = function (path) { var self = this; return this.op(function () { return self.fstatus(fpath(0x0A, 0, path), 'borrar ' + path); }); };
  D.rename = function (from, to) {
    var self = this;
    return this.op(function () {
      var block = new Uint8Array(400);
      [[0, from], [200, to]].forEach(function (x) { var s = remote(x[1]); for (var i = 0; i < Math.min(199, s.length); i++) block[x[0] + i] = s.charCodeAt(i) & 0x7f; });
      return self.fstatus(freq(0x17, sept(0), sept(400), block), 'renombrar ' + from);
    });
  };
  function remote(p) { var ROOT = '/SP404REMOTE//'; return p.indexOf(ROOT) === 0 ? p : p.indexOf('SD:') === 0 ? '/' + p.slice(3).replace(/^[\/\\]+/, '') : ROOT + '/' + p.replace(/^[\/\\]+/, ''); }
  S4.remote = remote;
  D.freeKb = function () { var self = this; return this.op(function () { return self.fstatus(fpath(0x18, 0, ''), 'espacio libre'); }); };

  /* Escribe un archivo completo (crea o sustituye). Como la app oficial: open 0x602 → write → close → stat. */
  /* Comprobar lo escrito (26.12.77, idea de SP Architect): los archivos de hasta 64 KB (PADCONF, patrones, pantallas) se vuelven
     a leer y se comparan byte a byte; si no coinciden se escriben otra vez (una vez). Las muestras se comprueban por tamaño. */
  D.verifyWrites = true; D.verified = 0; D.rewritten = 0;
  D.writeFile = async function (path, data, prog) {
    var self = this, size = await this._writeOnce(path, data, prog);
    if (self.verifyWrites !== false && data.length <= 65536 && self.readFile) {
      for (var k = 0; k < 2; k++) {
        var back = await self.readFile(path), same = back.length === data.length;
        for (var i = 0; same && i < data.length; i++) if (back[i] !== data[i]) same = false;
        if (same) { self.verified++; return size; }
        if (k === 0) { self.rewritten++; if (self.log) self.log('USB: ' + path.split('/').pop() + ' no coincide al volver a leerlo: se escribe otra vez'); size = await self._writeOnce(path, data, prog); }
      }
      throw new Error('El archivo ' + path.split('/').pop() + ' no ha quedado bien en la SP (comprobado al volver a leerlo)');
    }
    return size;
  };
  D._writeOnce = function (path, data, prog) {
    var self = this;
    return this.op(async function () {
      var h = await self.fopen(path, 0x602), err = null;
      try { await self.fseek(h, 0); if (data.length) await self.fwrite(h, data, prog); } catch (e) { err = e; }
      await self.fclose(h, 20000).catch(function (e) { if (!err) err = e; });
      if (err) throw err;
      var st = await self.stat(path);
      if (!st || st.size !== data.length) throw new Error('El archivo quedó mal en la SP (' + (st ? st.size : 0) + ' de ' + data.length + ' bytes)');
      return st.size;
    });
  };
  /* Recorre una carpeta entera → [{path, size}] (para copias y para abrir proyectos) */
  D.walk = async function (path, onEach) {
    var out = [], stack = [path];
    while (stack.length) {
      var p = stack.pop(), l = await this.listDir(p, true);
      l.forEach(function (e) { var full = join(p, e.name); if (e.dir) stack.push(full); else { out.push({ path: full, size: e.size }); if (onEach) onEach(full); } });
    }
    return out;
  };

  // ----- proyecto y pads -----
  /* Ajustes del proyecto (7D): nombres de los 16 proyectos, tempos de banco, protección */
  D.projectInfo = async function (project) {
    var self = this, names = [], got = 0;
    return this.op(async function () {
      var all = new Promise(function (res) {
        var w = { match: function (m) { if (m.ch === 5 && m.p[0] === 0x35 && m.p.length > 2) { names[m.p[1]] = asc(m.p.slice(2)).trim(); got++; } return got >= 16; }, res: res, rej: res };
        w.timer = setTimeout(function () { var i = self.waiters.indexOf(w); if (i >= 0) self.waiters.splice(i, 1); res(); }, 3000); self.waiters.push(w);
      });
      var set = await self.ctrl([0xFD, project, 0x00], function (p) { return p[0] === 0x7D && p[1] === project; }, 3000, 'ajustes del proyecto');
      await all;
      var words = []; for (var i = 0; i < 28; i++) words.push(rd32(set, 3 + i * 4));
      var tempos = [], prot = [];
      for (var b = 0; b < 10; b++) { var w = words[12 + b]; prot.push((w & 1) === 1); var t = ((w >>> 1) & 0xFFFF) / 100; tempos.push(t > 20 ? t : 90); }
      var pv = (words[0] & 0xFFFF) / 100;
      return { project: project, names: names, name: asc(set.slice(115, 147)).trim(), words: words, tempos: tempos, protected: prot,
        projectTempo: pv >= 20 ? pv : 90, tempoSel: ((words[0] >>> 16) & 1) ? 'project' : 'bank' };
    });
  };
  /* Los 160 pads del proyecto ACTUAL tal como están ahora en la SP (palabras como en PADCONF, nombre) */
  D.livePads = function (onEach) {
    var self = this;
    return this.op(async function () {
      var words = [], names = [];
      for (var pad = 0; pad < 160; pad++) {
        var b = await self.padBlock(pad), w = [];
        for (var k = 0; k < 43; k++) w.push(rd32(b.raw, 3 + k * 4));
        words.push(w); names.push(b.name);
        if (onEach) onEach(pad);
      }
      return { words: words, names: names };
    });
  };
  /* Proyecto actual de la SP (como la app de Roland): 9A proj 00 → 1A status; luego el sondeo enseña el proyecto nuevo */
  D.selectProject = function (p0) {
    var self = this;
    return this.op(async function () {
      var r = await self.ctrl([0x9A, p0, 0x00], function (p) { return p[0] === 0x1A; }, 10000, 'cambiar de proyecto');
      if (r.length === 2 && r[1] !== 0) throw new Error('La SP no ha cambiado de proyecto (código ' + r[1] + ')');
      for (var i = 0; i < 40; i++) { var st = await self.status(); if (st.project === p0) return st; await new Promise(function (ok) { setTimeout(ok, 150); }); }
      throw new Error('La SP no ha cambiado al proyecto ' + (p0 + 1));
    });
  };
  /* Escribir un proyecto entero en el proyecto ACTUAL (la «Import to MKII» de la app de Roland, como SparkyMK2 restore_project):
     FB → 92 64 (BORRA el proyecto actual) → escribir los archivos → B1 proj (recargar, 31 y luego 2C) → FC.
     files = [[ruta relativa a PROJECT_NN, Uint8Array]] en orden: PADCONF, PICTURE, PTN (.CHN primero), SMPL. */
  D.restoreProject = async function (p0, files, prog) {
    var self = this, base = S4.projPath(p0 + 1), err = null, wrote = 0;
    var st = await this.op(function () { return self.status(); });
    if (st.project !== p0) throw new Error('El proyecto ' + (p0 + 1) + ' no es el actual de la SP');
    await this.op(function () { return self.fire([0xFB, 0x00, 0x00]); });
    try {
      var r = await this.op(function () { return self.ctrl([0x92, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00], function (p) { return p[0] === 0x12; }, 15000, 'preparar'); });
      if (r[1]) throw new Error('La SP no deja escribir el proyecto (código ' + r[1] + ')');
      for (var i = 0; i < files.length; i++) {
        if (prog) prog(i, files.length, files[i][0]);
        await this.writeFile(join(base, files[i][0]), files[i][1]);
        wrote++;
      }
      await this.op(async function () {
        var got2C = self.wait(function (m) { return m.ch === 5 && m.p[0] === 0x2C; }, 20000, 'recargar el proyecto');
        got2C.catch(function () { });
        var r2 = await self.ctrl([0xB1, p0, 0x00], function (p) { return p[0] === 0x31; }, 15000, 'recargar');
        if (r2[1]) throw new Error('La SP no ha recargado el proyecto (código ' + r2[1] + ')');
        await got2C;
      });
    } catch (e) { err = e; }
    await this.op(function () { return self.fire([0xFC, 0x00, 0x00]); }).catch(function () { });
    if (err) { err.wrote = wrote; throw err; }
    return wrote;
  };
  /* Patrones sueltos como la app de Roland 4.05 (CSMPLImport::ExecPattern + PatternImportSMF), sin borrar el proyecto:
     se escriben los PTN/PTN000nn.BIN en la carpeta del proyecto ACTUAL y luego «AC 00 00» hace que la SP los cargue (respuesta 2C).
     Los patrones que sobran se borran con «AF patrón 00 00» (PatternDeleteFromClipBoard; respuesta 2F). */
  D.patternStatus = function (n) { var self = this; return this.op(function () { return self.ctrl([0xAB, n & 0xFF, (n >> 8) & 0xFF], function (p) { return p[0] === 0x2B; }, 3000, 'estado del patrón'); }); };
  D.importPatterns = async function (p0, files, removeIdx, prog) {
    var self = this, base = S4.projPath(p0 + 1), out = { wrote: 0, removed: 0, reply: null };
    var st = await this.op(function () { return self.status(); });
    if (st.project !== p0) throw new Error('El proyecto ' + (p0 + 1) + ' no es el actual de la SP');
    await this.op(function () { return self.fire([0xFB, 0x00, 0x00]); });
    try {
      for (var i = 0; i < files.length; i++) { if (prog) prog(i, files.length, files[i][0]); await this.writeFile(join(base, files[i][0]), files[i][1]); out.wrote++; }
    } finally { await this.op(function () { return self.fire([0xFC, 0x00, 0x00]); }).catch(function () { }); }
    if (files.length) {
      var r = await this.op(function () { return self.ctrl([0xAC, 0x00, 0x00], function (p) { return p[0] === 0x2C; }, 20000, 'cargar los patrones'); });
      out.reply = Array.prototype.slice.call(r, 0, 8);
      if (r[1]) throw new Error('La SP no ha cargado los patrones (código ' + r[1] + ')');
    }
    for (var j = 0; j < (removeIdx || []).length; j++) {
      var n = removeIdx[j];
      var r2 = await this.op(function () { return self.ctrl([0xAF, n & 0xFF, (n >> 8) & 0xFF, 0x00, 0x00], function (p) { return p[0] === 0x2F; }, 8000, 'borrar patrón'); });
      if (r2[1]) throw new Error('La SP no ha borrado el patrón ' + (n + 1) + ' (código ' + r2[1] + ')');
      out.removed++;
    }
    return out;
  };
  function bracket(self, fn) { return self.op(async function () { await self.fire([0xFB, 0x00, 0x00]); try { return await fn(); } finally { await self.fire([0xFC, 0x00, 0x00]).catch(function () { }); } }); }
  D.deletePad = function (pad) { var self = this; return bracket(this, function () { return self.cmd([0x91].concat(u16(pad), [0x00, 0x00]), 0x11, 'borrar pad'); }); };
  D.truncatePad = function (pad) { var self = this; return bracket(this, function () { return self.cmd([0x98].concat(u16(pad)), 0x18, 'recortar'); }); };
  D.normalizePad = function (pad) { var self = this; return bracket(this, function () { return self.cmd([0xA3].concat(u16(pad)), 0x23, 'normalizar'); }); };
  D.movePad = function (src, dst, exchange) { var self = this; return bracket(this, function () { return self.cmd([0x95].concat(u16(src), u16(dst), u16(exchange ? 1 : 0)), 0x15, 'mover pad'); }); };
  /* Nombre del proyecto (35 proyecto nombre…; SparkyMK2): la SP solo renombra el proyecto que tiene abierto; hasta 31 caracteres ASCII */
  D.setProjectName = function (project0, name) {
    var self = this, nm = String(name || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 31), b = [0x35, project0 & 0xFF];
    for (var i = 0; i < nm.length; i++) b.push(nm.charCodeAt(i));
    return this.op(function () { return self.ctrl(b, function (p) { return p[0] === 0x35 && p[1] === (project0 & 0xFF); }, 3000, 'nombre del proyecto'); });
  };
  D.setPadName = function (pad, name) {
    var self = this, nm = String(name || '').replace(/[^\x20-\x7e]/g, '').slice(0, 23), b = [0x02].concat(u16(pad));
    for (var i = 0; i < nm.length; i++) b.push(nm.charCodeAt(i));
    return this.op(function () { return self.ctrl(b, function (p) { return p[0] === 0x02; }, 3000, 'nombre del pad'); });
  };
  /* Ajustes de pad (set parameter 01 id): los mismos que edita la app oficial */
  S4.PARAM = { start: 0x67, end: 0x68, level: 0x69, gate: 0x6A, loop: 0x6B, mute: 0x6D, flags: 0x70, tempo: 0x6F, loopTop: 0x71, pitch: 0x73, fine: 0x74, playMode: 0x75, speed: 0x76, vinyl: 0x77, balance: 0x78, bus: 0x7A, attack: 0x7C, hold: 0x7D, release: 0x7E };   // 0x66 + palabra (22–24 = envolvente AHR)   // con Vinyl el tono va en speed (0x76, Time Stretch)
  D.setPadParams = function (pad, prm) {
    var self = this, P = S4.PARAM;
    return this.op(async function () {
      for (var k in prm) { if (!(k in P) || prm[k] == null) continue; await self.setParam(P[k], pad, prm[k] | 0); }
    });
  };
})(typeof window !== 'undefined' ? window : globalThis);
