/* SP Live Head / MPC-Head · melodee.js (común) — proyectos de Melodee (.mldp) → modelo de la app.
 *
 * Formato sacado del código de ellic-core (Kerem Kilic, Ellic Studio, licencia MIT: src/melodee/model/project_file.cpp,
 * sampler.h, limits.h, project.h, pattern.h; shell/mpc_wav_slices.h). El código de aquí es propio.
 *
 * Archivo: «MELODEE1» y secciones [4 letras][u32 longitud][contenido], todo little-endian; el texto es u8 longitud + bytes.
 * Un lector salta lo que no conoce. Lo que se usa:
 *   PROJ  nombre, tempo (décimas de BPM), swing, tono, escala
 *   TPQN  pulsos por negra de los tiempos del archivo (sin ella, 96)
 *   TRAK  pista t (16): motor (6 = sampler/kit, 7 MIDI, 8 plugin, 9 keygroup, 10 audio), nombre, valores, mezcla,
 *         cadena de efectos, y los pads de los bancos A–D; KITX los de E–H (pad n = nota 36 + n, 128 pads)
 *   PAD4  modo de muestra del pad (loop, punto de loop, mono, filtro, warp…)
 *   PCOL  color propio de cada pad (u8 pista, u8 nº, y por pad u8 pad + u32 0x00RRGGBB); PKCL el que traía su kit
 *   SMPL / SMPX  muestra n: ruta en la tarjeta («/media/<tarjeta>/…») y nombre
 *   EVNT  patrón p (128 por pista, A–H × 16) de la pista t: largo en pulsos y notas (pulso, duración, tecla, velocidad,
 *         probabilidad, banderas: 8 = silenciada); ELEN duraciones largas; PTCH semitonos por nota (16 Levels Tune);
 *         SLCE corte por nota (Chop: corte + 1); los cortes están en el WAV (bloque «atem», JSON, como la MPC)
 *   TIME  compás (índice de una tabla), «BPM por patrón» y tempos; TIM2 el tempo de cada patrón; PSIG su compás
 *   PLGT  pista t de plug-in (u8 pista, u8 entrada); PLUG entrada e: ruta del plug-in en la tarjeta, su estado (u32 + bytes; el
 *         de un CLAP empieza por «MCLP»), id, nombre, transporte y último preset. BassHead (instrumento de Sampled Head) pasa
 *         a Live como su VST3 con el mismo estado; los demás plug-ins, aviso. */
(function () {
  'use strict';
  var M = SPL.model;
  var X = SPL.melodee = {};

  /* ---------- lectura de bajo nivel ---------- */
  function Reader(u8, start, end) { this.b = u8; this.p = start || 0; this.end = end == null ? u8.length : end; this.ok = true; }
  Reader.prototype.done = function () { return this.p >= this.end; };
  Reader.prototype.u8 = function () { if (this.p >= this.end) { this.ok = false; return 0; } return this.b[this.p++]; };
  Reader.prototype.u16 = function () { var a = this.u8(); return a | (this.u8() << 8); };
  Reader.prototype.i16 = function () { var v = this.u16(); return v >= 0x8000 ? v - 0x10000 : v; };
  Reader.prototype.u32 = function () { var a = this.u16(); return a + this.u16() * 65536; };
  Reader.prototype.i8 = function () { var v = this.u8(); return v >= 128 ? v - 256 : v; };
  Reader.prototype.text = function () {
    var n = this.u8(), s = this.b.subarray(this.p, Math.min(this.end, this.p + n)); this.p += n;
    if (this.p > this.end) this.ok = false;
    try { return new TextDecoder('utf-8').decode(s); } catch (e) { return String.fromCharCode.apply(null, s); }
  };
  Reader.prototype.skip = function (n) { this.p += n; if (this.p > this.end) this.ok = false; };

  // tabla de compases de Melodee (model/project.h: time_signatures)
  var SIGS = [[1, 4], [2, 4], [3, 4], [4, 4], [5, 4], [6, 4], [7, 4], [8, 4], [9, 4], [3, 8], [5, 8], [6, 8], [7, 8], [9, 8], [11, 8], [12, 8],
    [13, 8], [15, 8], [5, 16], [7, 16], [9, 16], [11, 16], [13, 16], [15, 16], [8, 8], [10, 8]];
  var ENGINES = { 0: 'vacía', 6: 'kit', 7: 'MIDI', 8: 'plugin', 9: 'keygroup', 10: 'audio' };
  var PPQ = 960, FIRST_NOTE = 36, PADS = 128;

  X.is = function (u8) { return !!u8 && u8.length > 8 && String.fromCharCode.apply(null, u8.subarray(0, 8)) === 'MELODEE1'; };

  /* ---------- el archivo → datos ---------- */
  X.parse = function (u8) {
    if (!X.is(u8)) throw new Error('No es un proyecto de Melodee (falta «MELODEE1»).');
    var out = { name: '', tempo: 120, swing: 50, sig: 3, seqTempo: false, patTempo: {}, patSig: {}, tracks: {}, samples: {}, sections: {}, plugins: {} };
    var fileTicks = 96;
    var ticks = function (v) { return Math.round(v * PPQ / fileTicks); };
    var trk = function (t) { return out.tracks[t] || (out.tracks[t] = { t: t, engine: 0, name: '', pads: {}, pats: {} }); };
    function readPad(r, T) {
      var n = r.u8() % PADS, pad = T.pads[n] || (T.pads[n] = { n: n });
      pad.sample = r.u16(); pad.start = r.u32(); pad.end = r.u32();
      pad.pitch = SPL.clamp(r.i16(), -24, 24); pad.fine = SPL.clamp(r.i16(), -50, 50);
      pad.level = Math.min(127, r.u8()); pad.pan = SPL.clamp(r.i16(), -50, 50);
      pad.oneShot = (r.u8() & 1) === 1; pad.reverse = r.u8() !== 0; pad.group = r.u8() % 17;
      pad.attack = r.u8(); pad.decay = r.u8(); pad.sustain = r.u8(); pad.release = r.u8(); pad.ownTempo = r.u16();
    }
    var r0 = new Reader(u8, 8);
    while (!r0.done() && r0.ok) {
      var tag = String.fromCharCode(r0.u8(), r0.u8(), r0.u8(), r0.u8()), len = r0.u32();
      if (!r0.ok || r0.p + len > u8.length) throw new Error('Proyecto de Melodee dañado (sección «' + tag + '»).');
      var r = new Reader(u8, r0.p, r0.p + len); r0.p += len;
      out.sections[tag] = (out.sections[tag] || 0) + 1;
      var t, p, T, pat, n, k, c;
      switch (tag) {
        case 'PROJ':
          out.name = r.text(); out.tempo = SPL.clamp(r.u16(), 300, 3000) / 10; out.swing = r.u8(); out.root = r.u8() % 12; out.scale = r.u8();
          break;
        case 'TPQN': fileTicks = Math.max(1, r.u16()); break;
        case 'TRAK':
          t = r.u8(); if (t >= 16) break;
          T = trk(t); T.engine = r.u8(); T.preset = r.u16(); T.name = r.text();
          n = r.u8(); r.skip(2 * n);                                         // valores del motor
          T.level = Math.min(127, r.u8()); T.pan = r.i16(); r.u8(); r.u8(); T.mute = r.u8() !== 0; T.solo = r.u8() !== 0;
          T.pattern = r.u8(); r.u8(); r.i16(); r.u8();                        // patrón, disposición, octava, última nota
          n = r.u8(); r.skip(4 * n);                                          // modulación
          r.u8(); n = Math.min(6, r.u8()); r.skip(n * (2 + 12));              // cadena de efectos
          r.u8(); r.u8(); r.u8(); r.u8(); r.u8();                             // banco, último pad, 16 Levels
          n = r.u8(); for (k = 0; k < n && r.ok; k++) readPad(r, T);
          break;
        case 'KITX':
          t = r.u8(); if (t >= 16) break;
          T = trk(t); n = r.u8(); for (k = 0; k < n && r.ok; k++) readPad(r, T);
          break;
        case 'PAD4':
          t = r.u8(); if (t >= 16) break;
          T = trk(t); n = r.u8();
          for (k = 0; k < n && r.ok; k++) {
            var pn = r.u8() % PADS, P4 = T.pads[pn] || (T.pads[pn] = { n: pn }), fl = r.u8();
            P4.loop = !!(fl & 1); P4.loopLock = !!(fl & 2); P4.mono = !!(fl & 4); P4.decayFromStart = !!(fl & 8);
            P4.loopStart = r.u32(); r.u8(); r.u8(); r.u8();                   // link, offset, sensibilidad
            P4.filter = r.u8(); P4.cutoff = r.u8(); P4.resonance = r.u8(); r.skip(5);
            P4.warp = r.u8(); P4.beats = r.u8(); P4.gain = r.i16();
          }
          break;
        case 'PCOL': case 'PKCL':                                             // color propio del pad / el que traía el kit (0xRRGGBB)
          t = r.u8(); if (t >= 16) break;
          T = trk(t); n = r.u8();
          for (k = 0; k < n && r.ok; k++) { var cn = r.u8() % PADS, cv = r.u32() % 0x1000000; (T[tag === 'PCOL' ? 'colors' : 'kitColors'] = T[tag === 'PCOL' ? 'colors' : 'kitColors'] || {})[cn] = cv; }
          break;
        case 'SMPL': case 'SMPX':
          n = tag === 'SMPX' ? r.u16() : r.u8();
          out.samples[n] = { path: r.text(), name: r.text() };
          break;
        case 'EVNT':
          t = r.u8(); p = r.u8(); if (t >= 16 || p >= 128) break;
          pat = trk(t).pats[p] = { len: Math.max(1, ticks(r.u32())), div: r.u8(), events: [] };
          c = r.u32();
          for (k = 0; k < c && r.ok; k++) {
            var ev = { tick: ticks(r.u32()), len: Math.max(1, ticks(r.u16())), key: r.u8(), vel: SPL.clamp(r.u8(), 1, 127), chance: Math.min(100, r.u8()), flags: r.u8(), pitch: 0, slice: 0 };
            if (r.ok) pat.events.push(ev);
          }
          break;
        case 'ELEN': case 'PTCH': case 'SLCE':
          t = r.u8(); p = r.u8(); pat = out.tracks[t] && out.tracks[t].pats[p]; c = r.u32();
          for (k = 0; k < c && r.ok; k++) {
            var at = r.u32(), v = tag === 'ELEN' ? r.u32() : r.u8();
            var e = pat && pat.events[at]; if (!e) continue;
            if (tag === 'ELEN') e.len = Math.max(1, ticks(v));
            else if (tag === 'PTCH') e.pitch = v >= 128 ? v - 256 : v;
            else e.slice = v;                                                  // corte + 1 (255: al azar)
          }
          break;
        case 'TIME':
          out.sig = r.u8(); out.seqTempo = r.u8() !== 0;
          for (k = 0; k < 16; k++) { v = r.u16(); if (v) out.patTempo[k] = SPL.clamp(v, 300, 3000) / 10; }
          break;
        case 'TIM2':
          c = r.u8(); for (k = 0; k < c && r.ok; k++) { v = r.u16(); if (v) out.patTempo[k] = SPL.clamp(v, 300, 3000) / 10; else delete out.patTempo[k]; }
          break;
        case 'PLGT':                                                          // pista de plug-in: TRAK decía «ninguno»
          t = r.u8(); k = r.u8(); if (t >= 16 || !r.ok) break;
          T = trk(t); T.engine = 8; T.plugin = k;
          break;
        case 'PLUG':
          k = r.u8(); n = r.u16();
          var pth = r.b.subarray(r.p, Math.min(r.end, r.p + n)); r.skip(n);
          c = r.u32(); var st = r.b.slice(r.p, Math.min(r.end, r.p + c)); r.skip(c);
          var pl = { path: new TextDecoder('utf-8').decode(pth), state: st, name: '' };
          if (!r.done()) { r.u32(); pl.name = r.text(); }
          if (r.ok) out.plugins[k] = pl;
          break;
        case 'PSIG':
          c = r.u8(); for (k = 0; k < c && r.ok; k++) { v = r.u8(); if (v) out.patSig[k] = v - 1; }
          break;
      }
    }
    return out;
  };

  /* ---------- cortes guardados en el WAV («atem»: JSON con «Slice 0», «Slice 1»… Start / End) ---------- */
  X.wavSlices = function (u8) {
    try {
      if (!u8 || u8.length < 12 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'RIFF') return [];
      var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), i = 12;
      while (i + 8 <= u8.length) {
        var id = String.fromCharCode(u8[i], u8[i + 1], u8[i + 2], u8[i + 3]), len = dv.getUint32(i + 4, true);
        if (id === 'atem') {
          var j = JSON.parse(new TextDecoder().decode(u8.subarray(i + 8, i + 8 + len)).replace(/\0+$/, ''));
          var v0 = j.value0 || {}, n = Number(v0['Num slices']) || 0, out = [];
          for (var s = 0; s < n; s++) { var sl = v0['Slice ' + s]; if (sl) out.push({ start: Number(sl.Start) || 0, end: Number(sl.End) || 0 }); }
          return out;
        }
        i += 8 + len + (len & 1);
      }
    } catch (e) { SPL.step('Melodee: cortes del WAV ilegibles (' + (e.message || e) + ')'); }
    return [];
  };

  /* ---------- plug-ins ---------- */
  // ¿Es BassHead? (Melodee/Plugins/BassHead/BassHead.clap, o su nombre)
  X.isBassHead = function (pl) { return !!pl && (/(^|\/)basshead(\.clap)?($|\/)/i.test(String(pl.path || '')) || /^basshead$/i.test(String(pl.name || ''))); };
  // estado guardado por Melodee («MCLP» + el del plug-in) → el texto de BassHead («basshead 1…»)
  X.pluginState = function (u8) {
    if (!u8 || !u8.length) return '';
    var b = u8.length >= 4 && String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) === 'MCLP' ? u8.subarray(4) : u8;
    var t = new TextDecoder('utf-8').decode(b).replace(/\0[\s\S]*$/, '');
    return /^basshead /.test(t) ? t : '';
  };

  /* ---------- la ruta de una muestra ---------- */
  // «/media/MPC SAMPLE/Melodee/Projects/x Samples/a.wav» → «Melodee/Projects/x Samples/a.wav» (desde la raíz de la tarjeta)
  X.cardPath = function (p) {
    p = String(p || '').replace(/\\/g, '/');
    var m = /^\/(?:media|mnt|run\/media\/[^/]+)\/[^/]+\/(.*)$/.exec(p);
    return m ? m[1] : p.replace(/^\/+/, '');
  };

  /* ---------- datos → modelo de la app ---------- */
  X.decode = async function (src, opts) {
    opts = opts || {};
    SPL.step('Melodee: leyendo ' + (src.name || 'proyecto') + '.mldp');
    var D = X.parse(await src.mldp());
    var P = { v: 2, name: opts.name || D.name || src.name || 'Proyecto de Melodee', origin: 'Melodee', padOrder: 'bottom', pads: [], padById: {}, patterns: [], tracks: [], warnings: [], levelScale: 'mpc' };
    P.melodee = { file: (src.name || D.name) + '.mldp', tracks: [] };

    // pistas de kit con sonidos o notas; las demás, aviso
    var kits = [], other = [], bass = [];
    Object.keys(D.tracks).map(Number).sort(function (a, b) { return a - b; }).forEach(function (t) {
      var T = D.tracks[t];
      var sounds = Object.keys(T.pads).some(function (n) { var x = T.pads[n]; return x.sample != null && x.sample !== 0xffff && D.samples[x.sample]; });
      var notes = Object.keys(T.pats).some(function (p) { return T.pats[p].events.length; });
      var plug = T.engine === 8 ? D.plugins[T.plugin] : null;
      if (T.engine === 6) { if (sounds || notes) kits.push(T); }
      else if (plug && X.isBassHead(plug)) { T.plug = plug; bass.push(T); }
      else if (T.engine && (notes || T.engine !== 7)) other.push((T.name || ('Pista ' + (t + 1))) + ' (' + (plug ? (plug.name || String(plug.path).split('/').pop()) : (ENGINES[T.engine] || ('motor ' + T.engine))) + ')');
    });
    if (other.length) P.warnings.push('Pistas de Melodee que la app no carga (solo pistas de kit y de BassHead): ' + other.join(', ') + '.');
    if (!kits.length && !bass.length) P.warnings.push('El proyecto no tiene pistas de kit con sonidos o notas.');

    // bancos: cada pista de kit ocupa los bancos que usa; con una sola pista, los mismos nombres
    var many = kits.length > 1, next = 0, appBank = {}, lost = 0;
    kits.forEach(function (T) {
      var used = {};
      Object.keys(T.pads).forEach(function (n) { var x = T.pads[n]; if (x.sample != null && D.samples[x.sample]) used[n >> 4] = 1; });
      Object.keys(T.pats).forEach(function (p) { T.pats[p].events.forEach(function (e) { var n = e.key - FIRST_NOTE; if (n >= 0 && n < PADS) used[n >> 4] = 1; }); });
      Object.keys(used).map(Number).sort(function (a, b) { return a - b; }).forEach(function (mb) {
        var letter = !many ? M.BANKS[mb] : (next < M.BANKS.length ? M.BANKS[next] : null); next++;
        if (!letter) { lost++; return; }
        appBank[T.t + ':' + mb] = letter;
        if (many) (P.bankLabels = P.bankLabels || {})[letter] = (T.name || ('Pista ' + (T.t + 1))) + ' · ' + 'ABCDEFGH'[mb];
      });
      P.melodee.tracks.push({ t: T.t, name: T.name });
    });
    if (lost) P.warnings.push(lost + ' banco(s) de Melodee no caben en los ' + M.BANKS.length + ' bancos de la app y no se han cargado.');

    // muestras (cada archivo se lee una vez)
    var cache = {}, missing = [], decodeErr = [];
    async function sampleBytes(n) {
      if (cache[n] !== undefined) return cache[n];
      var s = D.samples[n], b = null;
      if (s) { try { b = await src.getSample(X.cardPath(s.path)); } catch (e) { b = null; } }
      if (!b && s) missing.push(String(s.path).split('/').pop());
      return (cache[n] = b);
    }
    function idOf(T, n) { var L = appBank[T.t + ':' + (n >> 4)]; return L ? M.padLabel(L, n & 15) : null; }
    var freeIds = function () {
      var out = [];
      M.BANKS.forEach(function (b) { for (var i = 1; i <= 16; i++) { var id = M.padLabel(b, i - 1); if (!P.padById[id]) out.push(id); } });
      return out;
    };

    async function makePad(T, x, id, sliceRange) {
      var bytes = await sampleBytes(x.sample); if (!bytes) return null;
      var s = D.samples[x.sample], nm = String(s.name || String(s.path).split('/').pop().replace(/\.[^.]+$/, '') || id);
      var pad = M.newPad(P, id);
      try { M.setPadAudio(pad, await M.decode(bytes), nm); }
      catch (e) { decodeErr.push(String(s.path).split('/').pop() + ' (' + (e.message || e) + ')'); M.removePad(P, id); return null; }
      var fr = pad.frames;
      var st = sliceRange ? sliceRange.start : x.start, en = sliceRange ? sliceRange.end : x.end;
      pad.start = SPL.clamp(Math.round(st || 0), 0, Math.max(0, fr - 1));
      // fin: 0 = el final; si no, el último fotograma que suena (como el End de la MPC; los cortes del WAV ya van pasado)
      pad.end = !en ? fr : Math.min(fr, en + (sliceRange ? 0 : (en < fr ? 1 : 0)));
      if (pad.end <= pad.start) pad.end = fr;
      pad.loop = !!x.loop;
      pad.loopTop = SPL.clamp(x.loopLock === false ? (x.loopStart || 0) : pad.start, pad.start, Math.max(pad.start, pad.end - 1));
      pad.gate = x.oneShot === false; pad.reverse = !!x.reverse;
      pad.level = x.level == null ? 100 : x.level; pad.pan = x.pan || 0;
      pad.pitch = x.pitch || 0; pad.fine = x.fine || 0; pad.mute = x.group || 0;
      // envolvente de Melodee (0–100; tiempo = 1 ms · 10000^(v/100)) → la de la app (127 = 3 s)
      var secs = function (v) { return 0.001 * Math.pow(10000, SPL.clamp(v || 0, 0, 100) / 100); };
      pad.attack = SPL.clamp(Math.round(secs(x.attack) * 0.3 / 3 * 127), 0, 127);
      pad.release = SPL.clamp(Math.round((secs(x.release) * 0.5 + 0.003) / 3 * 127), 0, 127); pad.hold = 100;
      pad.mlEnv = { attack: x.attack, decay: x.decay, sustain: x.sustain, release: x.release, decayFromStart: !!x.decayFromStart };
      if (T.colors && T.colors[x.n] != null) pad.color = T.colors[x.n];
      // Warp «Seq» de Melodee (warp = 1: sigue el tempo; «beats» negras, o 0 = su tempo propio en décimas) → STRETCH
      if (x.warp === 1 && !sliceRange) {
        var wb = x.beats > 0 ? x.beats : (x.ownTempo > 0 ? (pad.end - pad.start) / pad.sr * (x.ownTempo / 10) / 60 : 0);
        if (wb > 0.05) pad.stretch = { beats: Math.round(wb * 100) / 100 };
      }
      pad.melodee = { track: T.t, pad: x.n, sample: x.sample, file: s.path };
      pad.vinyl = true;
      return pad;
    }

    // pads
    for (var ki = 0; ki < kits.length; ki++) {
      var T = kits[ki];
      var ns = Object.keys(T.pads).map(Number).sort(function (a, b) { return a - b; });
      for (var j = 0; j < ns.length; j++) {
        var x = T.pads[ns[j]];
        if (x.sample == null || x.sample === 0xffff || !D.samples[x.sample]) continue;
        var id = idOf(T, x.n); if (!id) continue;
        await makePad(T, x, id);
      }
    }

    // patrones: el patrón p de todas las pistas de kit es el patrón p de la app (A01 = 1.º)
    var pats = {}, orphan = 0, sliceNo = 0, sliceMade = {}, sliceLost = 0, tuned = {};
    var sigOf = function (p) { var i = D.seqTempo && D.patSig[p] != null ? D.patSig[p] : D.sig; return SIGS[i] || SIGS[3]; };
    var bpmOf = function (p) { return D.seqTempo && D.patTempo[p] ? D.patTempo[p] : D.tempo; };
    for (ki = 0; ki < kits.length; ki++) {
      T = kits[ki];
      var ps = Object.keys(T.pats).map(Number).sort(function (a, b) { return a - b; });
      for (j = 0; j < ps.length; j++) {
        var p = ps[j]; if (p >= M.BANKS.length * 16) continue;
        var src0 = T.pats[p], sg = sigOf(p);
        var pid = M.padLabel(M.BANKS[p >> 4], p & 15);
        var pat = pats[pid] || (pats[pid] = { id: pid, bpm: Math.round(SPL.clamp(bpmOf(p), 20, 300) * 100) / 100, tsNum: sg[0], tsDen: sg[1], beats: 0, clips: {} });
        pat.beats = Math.max(pat.beats, src0.len / PPQ);
        for (var q = 0; q < src0.events.length; q++) {
          var e = src0.events[q];
          if (e.flags & 8) continue;                                           // silenciada
          var n = e.key - FIRST_NOTE; if (n < 0 || n >= PADS) { orphan++; continue; }
          var pid2 = idOf(T, n), pad = pid2 && P.padById[pid2];
          if (!pad) { orphan++; continue; }
          // golpe de un corte (Chop): una copia del pad con ese corte, en un pad libre
          if (e.slice && e.slice !== 255) {
            var key = pid2 + ':' + e.slice;
            if (sliceMade[key] === undefined) {
              var sl = X.wavSlices(await sampleBytes(T.pads[n].sample))[e.slice - 1], free = freeIds()[0];
              sliceMade[key] = null;
              if (sl && free) {
                var cp = await makePad(T, T.pads[n], free, sl);
                if (cp) { cp.name = (pad.name + ' · ' + e.slice).slice(0, 23); sliceMade[key] = cp.id; sliceNo++; }
              } else sliceLost++;
            }
            if (sliceMade[key]) pad = P.padById[sliceMade[key]];
          }
          var tt = (e.tick % src0.len) / PPQ, dd = e.len / PPQ;
          if (e.pitch) tuned[pad.id] = 1;
          (pat.clips[pad.id] = pat.clips[pad.id] || []).push({ t: tt, d: dd, v: e.vel, k: M.padNote(pad.index), _p: e.pitch || 0 });
        }
      }
    }
    // pistas de BassHead: sus notas tal cual (36–99 = A01–D16 de sus bancos), aparte de los pads; en Live, su VST3 con su estado
    P.plugins = bass.map(function (T) { return { t: T.t, name: T.name || 'BassHead', plugin: 'BassHead', state: X.pluginState(T.plug.state) }; });
    bass.forEach(function (T) {
      Object.keys(T.pats).map(Number).sort(function (a, b) { return a - b; }).forEach(function (p) {
        if (p >= M.BANKS.length * 16) return;
        var src0 = T.pats[p], sg = sigOf(p), pid = M.padLabel(M.BANKS[p >> 4], p & 15);
        var list = src0.events.filter(function (e) { return !(e.flags & 8); }).map(function (e) { return { t: (e.tick % src0.len) / PPQ, d: e.len / PPQ, v: e.vel, k: e.key }; });
        if (!list.length) return;
        var pat = pats[pid] || (pats[pid] = { id: pid, bpm: Math.round(SPL.clamp(bpmOf(p), 20, 300) * 100) / 100, tsNum: sg[0], tsDen: sg[1], beats: 0, clips: {} });
        pat.beats = Math.max(pat.beats, src0.len / PPQ);
        (pat.plug = pat.plug || {})[T.t] = list.sort(function (a, b) { return a.t - b.t || a.k - b.k; });
      });
    });
    if (bass.length) P.warnings.push(bass.length + ' pista(s) de BassHead: en Ableton Live van con el plugin BassHead (VST3) y sus ajustes de la MPC; en la app no se ven ni se editan.');

    // pads tocados con tono por nota (16 Levels Tune): pad cromático con sus notas en su pista
    Object.keys(pats).forEach(function (pid) {
      var pat = pats[pid];
      Object.keys(pat.clips).forEach(function (padId) {
        var list = pat.clips[padId], pad = P.padById[padId];
        if (pad && tuned[padId]) { pad.chromatic = true; list.forEach(function (nt) { nt.k = SPL.clamp(60 + nt._p, 0, 127); }); }
        list.forEach(function (nt) { delete nt._p; });
      });
      // los pads normales van al banco (clave = letra del banco, nota de la rejilla)
      Object.keys(pat.clips).forEach(function (padId) {
        var pad = P.padById[padId]; if (!pad || pad.chromatic) return;
        var L = pad.bank; pat.clips[L] = (pat.clips[L] || []).concat(pat.clips[padId]); delete pat.clips[padId];
      });
      Object.keys(pat.clips).forEach(function (k) { pat.clips[k].sort(function (a, b) { return a.t - b.t || a.k - b.k; }); });
      if (!pat.beats) pat.beats = pat.tsNum * 4 / pat.tsDen;
      P.patterns.push(pat);
    });
    if (sliceNo) P.warnings.push(sliceNo + ' corte(s) de Chop tocados en las secuencias se han puesto en pads libres (un pad por corte).');
    if (sliceLost) P.warnings.push(sliceLost + ' corte(s) de Chop no se han podido poner (sin pads libres o sin cortes en el WAV): suenan con el pad entero.');
    if (Object.keys(tuned).length) P.warnings.push(Object.keys(tuned).length + ' pad(s) tocados con tono por nota (16 Levels Tune) pasan a cromático.');
    if (orphan) P.warnings.push(orphan + ' nota(s) de pads sin sonido se han quitado.');
    if (missing.length) P.warnings.push('Faltan ' + missing.length + ' muestra(s): ' + missing.slice(0, 8).join(', ') + (missing.length > 8 ? '…' : '') + '. Abre el zip o la carpeta con el .mldp y su carpeta «' + (D.name || src.name) + ' Samples».');
    if (decodeErr.length) P.warnings.push('No se pudieron leer: ' + decodeErr.join(', '));

    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    var bpm = Math.round(D.tempo * 100) / 100;
    P.tempo = { banks: M.BANKS.map(function () { return bpm; }), project: bpm, sel: D.seqTempo ? 'bank' : 'project', pats: {} };
    P.patterns.forEach(function (pt) { P.tempo.pats[pt.id] = pt.bpm; });
    if (!P.patterns.length) { M.newPattern(P, 'A01', { bpm: bpm, tsNum: SIGS[D.sig] ? SIGS[D.sig][0] : 4, tsDen: SIGS[D.sig] ? SIGS[D.sig][1] : 4 }); P.warnings.push('El proyecto no tiene patrones: se ha creado A01 vacío.'); }
    if (D.swing && D.swing !== 50) P.warnings.push('El swing de Melodee (' + D.swing + ' %) no se aplica a las notas.');
    M.tracks(P);
    SPL.step('Melodee: ' + kits.length + ' pista(s) de kit, ' + P.pads.length + ' pad(s), ' + P.patterns.length + ' patrón(es)');
    return P;
  };
})();
