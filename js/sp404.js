/* SP Live Head — proyectos de la SP-404MK2 → modelo de la app.
 * Origen: carpeta PROJECT_xx (PADCONF.BIN, PTN/*.BIN, SMPL/*.SMP), su .zip, o la propia SP por USB (sp-device.js).
 *
 * Formato (docs del proyecto «SP404MK2_formato_proyecto.md» y SparkyMK2 docs/re):
 *  - PADCONF.BIN (big-endian): 'RFPD'; ajustes del proyecto en 0x10 (28 palabras; palabra 12+banco = protección (bit 0) y
 *    tempo del banco ×100 (bits 1–16)); nombre en 0x80; 160 registros de pad de 43 palabras en 0xA0; nombres en 0x6C20.
 *    Campo n del pad = parámetro 0x66+n: 0 tamaño .SMP, 1 Start, 2 End (bytes), 3 Level, 4 Gate, 5 Loop (7FFFFFFF = sí),
 *    7 Mute Group, 9 BPM×100, 10 banderas (32 = One Shot), 11 Loop Top (bytes), 13 Pitch, 14 Fine, 15 Play Mode
 *    (1/3 = al revés), 18 Balance (64 = centro).
 *  - PTN: registros de 8 bytes (b0 = ticks hasta el siguiente, b1 = 0x2F + pad dentro del grupo, b2 & 0x0F = grupo
 *    (0 = A–E, 1 = F–J), b3 = tecla cromática, b4 = velocidad, b6–7 = duración en ticks); fin 0x8C + pie de 8 bytes. 480 ppq.
 *  - SMP: 'RFWV', cabecera de 512 B, PCM 16 bit big-endian (mono o estéreo).
 */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var Q = SPL.sp = {};
  var NAMES = 'ABCDEFGHIJ';
  /* Tecla de las notas tocadas en CHROMATIC (b3) = 133 + posición del pad en la escala (0 = pad 13, abajo a la izquierda … 15 = pad 4).
     El tono original es el «pad del 0» (ajuste de la SP, que no va en el proyecto): con el 0 en el pad 5 (lo del usuario) b3 = 141 + semitonos
     (−8…+7 = 133…148, el rango de «demo sh»; las notas de TR-REC llevan 141). Con el 0 en el pad 9, b3 = 137 + semitonos («demo sh 2»).
     Corregido el 04-12-2026: antes se usaba el orden de los pads de arriba abajo (b3 − 137 con el 0 en el pad 5: la SP tocaba lo enviado
     por la app 4 semitonos más bajo y la escala de la app no era la de la SP). La app usa su ajuste «0 en el pad N» (CHROMATIC). */
  Q.chromZeroPad = function () { try { var z = Number(localStorage.getItem('splive.chromZero')); return z >= 1 && z <= 16 ? z : 5; } catch (e) { return 5; } };
  Q.b3Zero = function () { return 133 + M.chromPos(Q.chromZeroPad() - 1); };

  function padname(i) { return NAMES[Math.floor(i / 16)] + String(i % 16 + 1).padStart(2, '0'); }
  function ascii(u8, a, b) { var s = ''; for (var i = a; i < b && u8[i] !== 0; i++) s += u8[i] < 128 ? String.fromCharCode(u8[i]) : '�'; return s.trim(); }

  // ---------- origen: zip, carpeta o lista {ruta: leer()} ----------
  function normPath(p) { return p.replace(/\\/g, '/').replace(/^\/+/, ''); }
  function skip(p) { return /^__MACOSX\//.test(p) || /(^|\/)\._/.test(p) || /(^|\/)\.DS_Store$/i.test(p); }
  Q.sourceFromZip = function (zip) {
    var list = [];
    zip.forEach(function (p, f) { if (!f.dir && !skip(p)) list.push({ path: normPath(p), read: function () { return f.async('uint8array'); } }); });
    return makeSource(list);
  };
  Q.sourceFromFiles = function (fileList) {
    var list = [];
    Array.prototype.forEach.call(fileList, function (f) {
      var p = normPath(f.webkitRelativePath || f.name);
      if (!skip(p)) list.push({ path: p, read: function () { return f.arrayBuffer().then(function (b) { return new Uint8Array(b); }); } });
    });
    return makeSource(list);
  };
  Q.makeSource = makeSource;
  function makeSource(list) {
    var pc = null;
    list.forEach(function (e) { if (/(^|\/)padconf\.bin$/i.test(e.path) && (!pc || e.path.length < pc.path.length)) pc = e; });
    if (!pc) return null;
    var root = pc.path.slice(0, pc.path.length - 'PADCONF.BIN'.length), files = {};
    list.forEach(function (e) { if (e.path.toLowerCase().indexOf(root.toLowerCase()) === 0) files[e.path.slice(root.length).toLowerCase()] = e; });
    return { files: files, root: root };
  }

  // ---------- PADCONF ----------
  Q.readPadconf = function (u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8.length < 0x6C00 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'RFPD') throw new Error('PADCONF.BIN no es válido (no empieza por RFPD).');
    var ver = u8[8], v2 = ver === 2;
    var padsAt = v2 ? 0x80 : 0xA0, namesAt = v2 ? 0x6C00 : 0x6C20;
    var set = []; for (var i = 0; i < 28; i++) set.push(dv.getUint32(0x10 + i * 4, false));
    var pads = [];
    for (var idx = 0; idx < 160; idx++) {
      var w = [], o = padsAt + idx * 172;
      for (var k = 0; k < 43; k++) w.push(dv.getUint32(o + k * 4, false));
      pads.push({ idx: idx, w: w, name: u8.length >= namesAt + (idx + 1) * 24 ? ascii(u8, namesAt + idx * 24, namesAt + (idx + 1) * 24) : '' });
    }
    return { version: ver, name: v2 ? '' : ascii(u8, 0x80, 0xA0), settings: set, pads: pads };
  };
  /* Palabra 0 de los ajustes (0x10): bits 0–15 tempo del proyecto ×100, bit 16 TEMPO SEL (1 = PROJECT) (SparkyMK2, parámetros 0A/0B) */
  Q.projectTempo = function (set) { var v = ((set[0] >>> 0) & 0xFFFF) / 100; return { project: v >= 20 ? v : 90, sel: ((set[0] >>> 16) & 1) ? 'project' : 'bank' }; };
  Q.bankTempos = function (set) { var t = []; for (var b = 0; b < 10; b++) { var v = ((set[12 + b] >>> 1) & 0xFFFF) / 100; t.push(v > 20 ? v : 90); } return t; };

  // ---------- SMP → WAV ----------
  Q.smpToWav = function (u8) {
    if (u8.length < 512 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'RFWV') throw new Error('no es un .SMP de la SP-404MK2');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var sr = dv.getUint32(8, false) || 48000, ch = dv.getUint32(12, false) || 1;
    var n = Math.floor((u8.length - 512) / 2) * 2;
    var wav = new Uint8Array(44 + n), o = new DataView(wav.buffer);
    function str(off, s) { for (var i = 0; i < s.length; i++) wav[off + i] = s.charCodeAt(i); }
    str(0, 'RIFF'); o.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
    o.setUint32(16, 16, true); o.setUint16(20, 1, true); o.setUint16(22, ch, true); o.setUint32(24, sr, true);
    o.setUint32(28, sr * ch * 2, true); o.setUint16(32, ch * 2, true); o.setUint16(34, 16, true);
    str(36, 'data'); o.setUint32(40, n, true);
    for (var i = 0; i < n; i += 2) { wav[44 + i] = u8[512 + i + 1]; wav[44 + i + 1] = u8[512 + i]; }
    return { wav: wav, sr: sr, ch: ch, frames: Math.floor(n / 2 / ch) };
  };

  // ---------- PTN ----------
  Q.readPtn = function (d) {
    var n = Math.floor(d.length / 8);
    if (n < 3) throw new Error('patrón demasiado corto');
    var foot = d.subarray(d.length - 8), bars = foot[0] || 1, tsCode = foot[4];
    var t = 0, notes = [], other = 0, endAt = n - 2, events = [];
    for (var i = 0; i < n - 1; i++) { if (d[i * 8 + 1] === 0x8C) { endAt = i; break; } }
    for (var j = 0; j < endAt; j++) {
      var r = d.subarray(j * 8, j * 8 + 8), t0 = t;
      t += r[0];
      var b1 = r[1];
      if (b1 >= 0x2F && b1 <= 0x7E) notes.push({ t: t0, pad: (b1 - 0x2F) + 80 * (r[2] & 0x0F), dur: r[6] | (r[7] << 8), vel: r[4], b2: r[2], b3: r[3], b5: r[5] });
      else if (b1 === 0x8D) other++;
      // se guardan como eventos las notas, los Roll (0x8D) y las marcas 0x80 que llevan algo más que la espera (b7 = FF: ¿marca de grabación?)
      // todos los registros como eventos (las esperas 0x80 «vacías» se marcan: al reescribir un patrón editado se pueden quitar)
      events.push({ t: t0, b: Array.prototype.slice.call(r), wait: b1 === 0x80 && !(r[2] || r[3] || r[4] || r[5] || r[6] || r[7]) });
    }
    // compás: por los ticks (480 por negra) si cuadran con los compases del pie; si no, por la tabla de SparkyMK2
    var num = t / (bars * 480);
    if (!(Math.abs(num - Math.round(num)) < 1e-9 && num >= 1 && num <= 7)) num = ({ 0: 4, 1: 3, 2: 2, 3: 3, 4: 5, 5: 6, 6: 7 })[tsCode] || 4;
    num = Math.round(num);
    return { bars: bars, tsNum: num, tsCode: tsCode, ticks: t || bars * num * 480, notes: notes, other: other, events: events };
  };

  /* Escribe un PTN (inverso exacto de readPtn; comprobado byte a byte con los patrones del usuario).
     events = [{ t: tick, b: [8 bytes] }] (notas 0x2F+pad y Roll 0x8D; b[0] se calcula). Cada registro lleva en b0 los ticks
     hasta el siguiente; si pasan de 255 se añaden registros de espera 0x80. Al final: 00 8C y el pie. */
  Q.TS_CODE = { 4: 0, 3: 1, 2: 2, 5: 4, 6: 5, 7: 6 };
  Q.writePtn = function (events, ticks, bars, tsCode) {
    var ev = events.slice().sort(function (a, b) { return a.t - b.t; }), out = [], cur = 0;
    function wait(n) { while (n > 0) { var k = Math.min(255, n); out.push([k, 0x80, 0, 0, 0, 0, 0, 0]); n -= k; } }
    if (ev.length && ev[0].t > 0) wait(ev[0].t);
    for (var i = 0; i < ev.length; i++) {
      var e = ev[i], next = i + 1 < ev.length ? ev[i + 1].t : ticks, gap = Math.max(0, next - e.t), r = e.b.slice(0, 8);
      r[0] = Math.min(255, gap); out.push(r); wait(gap - r[0]);
    }
    if (!ev.length) wait(ticks);
    out.push([0, 0x8C, 0, 0, 0, 0, 0, 0]);
    out.push([bars & 255, 0, 0, 0, tsCode & 255, 0x80, bars & 255, 1]);
    var u = new Uint8Array(out.length * 8); out.forEach(function (r, i) { u.set(r, i * 8); });
    return u;
  };

  /* Decodifica un origen (zip, carpeta o SP por USB) → modelo de la app.
     opts.live = { words: [160 × [43 palabras]], names: [160], tempos: [10] } (estado real leído por USB: manda sobre PADCONF) */
  Q.decode = async function (src, opts) {
    opts = opts || {};
    SPL.step('Leyendo PADCONF.BIN');
    var pc = Q.readPadconf(await src.files['padconf.bin'].read());
    var tempos = (opts.live && opts.live.tempos) || Q.bankTempos(pc.settings);
    var pt = (opts.live && opts.live.words) && opts.live.setWords ? Q.projectTempo(opts.live.setWords) : Q.projectTempo(pc.settings);
    var tSel = pt.sel, tProj = pt.project;
    function tempoFor(bank) { return tSel === 'project' ? tProj : tempos[bank]; }
    var P = { v: 2, name: opts.name || pc.name || 'SP-404MK2', origin: 'SP-404MK2', padOrder: 'top', pads: [], padById: {}, patterns: [], tracks: [], warnings: [] };
    if (pc.version === 2) P.warnings.push('PADCONF.BIN de una versión antigua del firmware (sin nombre de proyecto).');
    SPL.step('Convirtiendo muestras (.SMP → WAV)');
    var smpKeys = [];
    for (var i = 0; i < 160; i++) {
      var w = (opts.live && opts.live.words && opts.live.words[i]) || pc.pads[i].w;
      var nm = (opts.live && opts.live.names && opts.live.names[i] != null) ? opts.live.names[i] : pc.pads[i].name;
      if (!w || !w[0]) continue;
      var key = ('smpl/BANK' + (Math.floor(i / 16) + 1) + '-' + String(i % 16 + 1).padStart(2, '0') + '.smp').toLowerCase();
      smpKeys.push({ i: i, w: w, nm: nm, key: key });
    }
    for (var s = 0; s < smpKeys.length; s++) {
      var it = smpKeys[s], f = src.files[it.key], id = padname(it.i);
      if (opts.onProgress) opts.onProgress(s, smpKeys.length, id);
      if (!f) { P.warnings.push('Falta la muestra ' + id + ' (' + it.key.toUpperCase() + ').'); continue; }
      var cv;
      try { cv = Q.smpToWav(await f.read()); } catch (e) { P.warnings.push('Muestra ' + id + ' no convertida: ' + e.message); continue; }
      var pad = M.newPad(P, id), w2 = it.w, bpf = 2 * cv.ch;
      function fr(bytes) { return Math.max(0, Math.min(cv.frames, Math.floor((bytes - 512) / bpf))); }
      pad.name = it.nm || id; pad.data = cv.wav; pad.sr = cv.sr; pad.ch = cv.ch; pad.frames = cv.frames;
      pad.start = w2[1] ? fr(w2[1]) : 0;
      pad.end = w2[2] ? fr(w2[2]) : cv.frames; if (!(pad.end > pad.start)) { pad.start = 0; pad.end = cv.frames; }
      pad.loopTop = w2[11] ? fr(w2[11]) : pad.start;
      pad.level = w2[3] > 0 && w2[3] <= 127 ? w2[3] : 127;
      pad.gate = w2[4] === 1; pad.loop = w2[5] === 0x7FFFFFFF;
      M.spExtras(pad, w2);
      pad.mute = w2[7] <= 10 ? w2[7] : 0;
      var tn = M.pitchFromSp(w2); pad.pitch = tn.pitch; pad.fine = tn.fine; pad.vinyl = tn.vinyl;
      if (!tn.vinyl && tn.stretch && Math.abs(tn.stretch - 10000) > 50) P.warnings.push('Pad ' + id + ': Time Stretch ' + (tn.stretch / 100).toFixed(1) + ' % (Vinyl apagado): la app no lo aplica.');
      var bal = w2[18]; pad.pan = (bal >= 13 && bal <= 115) ? Math.max(-50, Math.min(50, bal - 64)) : 0;
      pad.wav = id + '_' + M.cleanName(pad.name) + '.wav';
      pad.spRaw = w2.slice(0, 25);
    }
    SPL.step('Leyendo patrones');
    var ptns = Object.keys(src.files).filter(function (k) { return /^ptn\/ptn\d+\.bin$/.test(k); }).sort();
    var chromVals = {}, raw = [];
    for (var j = 0; j < ptns.length; j++) {
      var k = parseInt(ptns[j].replace(/\D/g, ''), 10);
      if (!(k >= 1 && k <= 160)) continue;
      try {
        var pt = Q.readPtn(await src.files[ptns[j]].read());
        raw.push({ id: padname(k - 1), bpm: tempoFor(Math.floor((k - 1) / 16)), pt: pt, file: 'PTN/PTN' + String(k).padStart(5, '0') + '.BIN' });
        pt.notes.forEach(function (e) { if (e.b3 && P.padById[padname(e.pad)]) (chromVals[e.pad] = chromVals[e.pad] || {})[e.b3] = 1; });
        if (pt.other) P.warnings.push('Patrón ' + padname(k - 1) + ': ' + pt.other + ' evento(s) de Roll Set no se han convertido.');
      } catch (e) { P.warnings.push('Patrón ' + ptns[j] + ' no leído: ' + e.message); }
    }
    // pad tocado con CHROMATIC = notas con varias teclas (b3). Una sola tecla no basta: en «demo sh 2» A13–A15 (bombo, charles,
    // caja) llevan todas b3 = 141 y no son cromáticos. El resto del banco sigue en su Drum Rack; b3 se conserva al guardar en la SP.
    Object.keys(chromVals).forEach(function (pi) { if (Object.keys(chromVals[pi]).length > 1) P.padById[padname(Number(pi))].chromatic = true; });
    raw.forEach(function (r) {
      var pat = { id: r.id, bpm: r.bpm, tsNum: r.pt.tsNum, tsDen: 4, beats: r.pt.ticks / 480, clips: {} };
      var b3z = Q.b3Zero();
      r.pt.notes.forEach(function (e) {
        var pad = P.padById[padname(e.pad)];
        if (!pad) { return; }
        var t = (e.t % r.pt.ticks) / 480, d = Math.max(e.dur, 1) / 480, v = Math.max(1, Math.min(127, e.vel)), n;
        if (pad.chromatic) (pat.clips[pad.id] = pat.clips[pad.id] || []).push(n = { t: t, d: d, v: v, k: 60 + (e.b3 ? e.b3 - b3z : 0) });
        else { (pat.clips[pad.bank] = pat.clips[pad.bank] || []).push(n = { t: t, d: d, v: v, k: M.padNote(pad.index) }); if (e.b3) n.b3 = e.b3; }
        if (e.b2 & 0xF0) n.x = e.b2 & 0xF0;          // bits de la SP sin descifrar: se conservan al volver a escribir
      });
      Object.keys(pat.clips).forEach(function (key) { pat.clips[key] = cleanNotes(pat.clips[key], pat.beats); });
      // para guardar en la SP: archivo, Roll y marcas (eventos que no son notas) y la firma para saber si se ha editado
      pat.sp = { file: r.file, ticks: r.pt.ticks, tsCode: r.pt.tsCode, tsNum: r.pt.tsNum,
        extra: r.pt.events.filter(function (ev) { return !ev.wait && !(ev.b[1] >= 0x2F && ev.b[1] <= 0x7E); }), sig: null };
      P.patterns.push(pat);
    });
    var lost = 0; raw.forEach(function (r) { r.pt.notes.forEach(function (e) { if (!P.padById[padname(e.pad)]) lost++; }); });
    if (lost) P.warnings.push(lost + ' nota(s) de pads sin muestra no se han cargado.');
    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    P.patterns.forEach(function (pt) { if (pt.sp) pt.sp.sig = Q.patSig(pt); });
    P.spPatIds = P.patterns.map(function (pt) { return pt.id; });
    if (!P.patterns.length) { M.newPattern(P, 'A01', { bpm: tempoFor(0), tsNum: 4, tsDen: 4 }); P.warnings.push('El proyecto no tiene patrones: se ha creado A01 vacío.'); }
    M.tracks(P);
    P.spInfo = { name: pc.name, tempos: tempos.slice(), project: tProj, sel: tSel, version: pc.version };
    P.tempo = { banks: tempos.slice(), project: tProj, sel: tSel };
    M.syncTempos(P);
    if (tSel === 'project') P.warnings.push('TEMPO SEL de este proyecto = PROJECT: todos los patrones van al tempo del proyecto (' + SPL.fmtBpm(tProj) + ' BPM), no al de su banco.');
    if (SPL.screens) { try { var pics = await SPL.screens.readFromSource(src); if (pics) P.pictures = pics; } catch (e) { SPL.step('Pantallas no leídas: ' + e.message); } }
    return P;
  };

  /* Firma de un patrón: si cambia, el patrón se ha editado en la app y hay que volver a escribirlo */
  Q.patSig = function (pat) {
    var c = {};
    Object.keys(pat.clips).sort().forEach(function (k) {
      var l = pat.clips[k]; if (!l || !l.length) return;
      c[k] = l.map(function (n) { return [Math.round(n.t * 480), Math.round(n.d * 480), n.v, n.k, n.b3 || 0, n.x || 0]; })
        .sort(function (a, b) { return a[0] - b[0] || a[3] - b[3]; });
    });
    return JSON.stringify({ c: c, b: Math.round(pat.beats * 480), n: pat.tsNum });
  };
  Q.patEdited = function (pat) { return !pat.sp || pat.sp.sig !== Q.patSig(pat); };
  Q.patIndex = function (id) { return M.BANKS.indexOf(id[0]) * 16 + Number(id.slice(1)) - 1; };
  Q.patFile = function (id) { return 'PTN/PTN' + String(Q.patIndex(id) + 1).padStart(5, '0') + '.BIN'; };
  /* Patrón de la app → PTN de la SP. Notas de pads sin muestra no se escriben. Los Roll y marcas del original se conservan
     si la longitud no ha cambiado. Devuelve { bytes, notes, skipped, lostExtra } */
  Q.patternToPtn = function (P, pat) {
    var ticks = Math.max(1, Math.round(pat.beats * 480)), tsNum = pat.tsNum || 4;
    var bars = Math.max(1, Math.round(ticks / (480 * tsNum)));
    var tsCode = pat.sp && pat.sp.tsNum === tsNum ? pat.sp.tsCode : (Q.TS_CODE[tsNum] != null ? Q.TS_CODE[tsNum] : 0);
    var ev = [], skipped = 0, count = 0;
    Object.keys(pat.clips).forEach(function (key) {
      var T = M.trackByIdx(P, key);
      (pat.clips[key] || []).forEach(function (n) {
        var pad, b3 = 0;
        if (P.padById[key]) { pad = P.padById[key]; b3 = Math.max(1, Math.min(255, Q.b3Zero() + (n.k - 60))); }      // pista cromática
        else { var i = M.padIndexFromNote(n.k); pad = i >= 0 ? P.padById[M.padLabel(key, i)] : null; b3 = n.b3 || 0; }
        if (!pad || (T && T.kind === 'chrom' && !P.padById[key])) { skipped++; return; }
        var idx = Q.patIndex(pad.id), t = Math.round(n.t * 480) % ticks;
        var dur = Math.max(1, Math.min(65535, Math.round(n.d * 480)));
        ev.push({ t: t, b: [0, 0x2F + (idx % 80), (idx >= 80 ? 1 : 0) | (n.x || 0), b3, Math.max(1, Math.min(127, Math.round(n.v || 100))), 0x40, dur & 255, dur >> 8] });
        count++;
      });
    });
    var lostExtra = 0;
    if (pat.sp && pat.sp.extra && pat.sp.extra.length) {
      if (pat.sp.ticks === ticks) pat.sp.extra.forEach(function (x) { ev.push({ t: x.t, b: x.b.slice() }); });
      else lostExtra = pat.sp.extra.length;
    }
    // la SP escribe las notas que empiezan a la vez por orden de pad; aquí también, para que sea estable
    ev.sort(function (a, b) { return a.t - b.t; });
    return { bytes: Q.writePtn(ev, ticks, bars, tsCode), notes: count, skipped: skipped, lostExtra: lostExtra };
  };

  // notas iguales y solapadas en la misma tecla (la SP las permite; Live no)
  function cleanNotes(list, L) {
    var per = {}, out = [];
    list.forEach(function (n) { (per[n.k] = per[n.k] || []).push(n); });
    Object.keys(per).forEach(function (k) {
      var a = per[k].sort(function (x, y) { return x.t - y.t; }), keep = [];
      a.forEach(function (n) {
        var last = keep[keep.length - 1];
        if (last && Math.abs(n.t - last.t) < 1e-6) return;
        if (last && last.t + last.d > n.t - 0.0005) last.d = Math.max(n.t - last.t - 0.0005, 0.01);
        keep.push(n);
      });
      keep.forEach(function (n) { n.d = Math.max(0.01, Math.min(n.d, L - n.t)); out.push(n); });
    });
    return out.sort(function (x, y) { return x.t - y.t || x.k - y.k; });
  }
  Q.cleanNotes = cleanNotes;

  /* Formato «sp» para las dos apps (SP Live Head y MPC-Head): zip de la SP o carpeta PROJECT_xx */
  SPL.formats.sp = {
    label: 'SP-404MK2',
    fromZip: async function (zip, name) {
      var src = Q.sourceFromZip(zip); if (!src) return null;
      SPL.step('Proyecto de la SP-404MK2');
      var P = await Q.decode(src, { name: String(name || '').replace(/\.zip$/i, '').replace(/^(SP404MK2_)?PROJECT_/i, '') });
      P.levelScale = 'sp'; return P;
    },
    fromFiles: async function (items, name) {
      var src = Q.sourceFromFiles(items); if (!src) return null;
      var P = await Q.decode(src, { name: String(name || '').replace(/^PROJECT_/i, '') });
      P.levelScale = 'sp'; return P;
    }
  };
})();
