/* move.js — exportar a Ableton Move: un set (.ablbundle) con hasta 4 pistas y 8 clips por pista. Común a SP Live Head y MPC-Head.
 * El set lo monta SH.move (sh-core), con las reglas comprobadas en el sistema 2.1.6 del Move. Aquí se decide qué va y se prepara el sonido:
 *  · la muestra de cada pad va lista (48 kHz, inicio/fin, reverse, ping-pong, bucle, ATTACK/HOLD/RELEASE y STRETCH ya hechos), con el mismo motor
 *    que suena en la app; nivel, panorama, tono, GATE y grupo de silencio van en la celda, para poder tocarlos en el Move
 *  · un banco conserva el sitio de sus pads (la rejilla 4×4 del Drum Rack); un canal los pone por orden; un pad cromático es una pista tocable */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model, V = SPL.move = {}, SR = 48000;
  V.can = function () { return !!(window.SH && SH.move && SH.move.build); };

  function cleanFile(s) { return String(s || '').replace(/[^\w\- áéíóúüñÁÉÍÓÚÜÑ]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 28); }
  function has(P, pat) { return Object.keys(pat.clips || {}).some(function (k) { return (pat.clips[k] || []).length; }); }

  /* Pistas posibles: [{ key, name, kind, pads, cellOf(pad), notes(pat), used }]. Un canal con más de 16 pads se parte. */
  V.tracks = function (P) {
    var out = [];
    M.liveTracks(P).forEach(function (T, ti) {
      if (!T.pads.length) return;
      if (T.kind === 'chrom') { out.push({ key: 'c' + ti, name: T.name.replace(' (cromático)', ''), kind: 'chrom', pads: T.pads, raw: function (pat) { return SPL.live.trackNotes(P, T, pat); } }); return; }
      for (var i = 0, n = Math.ceil(T.pads.length / 16); i < n; i++) (function (i) {
        var pads = T.pads.slice(i * 16, i * 16 + 16), by = {};
        pads.forEach(function (p, k) { by[T.noteOf(p)] = T.bank ? M.padNote(p.index) - 36 : k; });
        out.push({ key: 'd' + ti + '.' + i, name: (T.bank ? M.bankName(P, T.bank) : T.name) + (n > 1 ? ' ' + (i + 1) : ''), kind: 'drum', pads: pads, cellOf: function (p) { return by[T.noteOf(p)]; },
          raw: function (pat) { return SPL.live.trackNotes(P, T, pat).filter(function (n) { return n.k in by; }).map(function (n) { return { t: n.t, d: n.d, v: n.v, k: 36 + by[n.k] }; }); } });
      })(i);
    });
    out.forEach(function (T) { T.used = 0; P.patterns.forEach(function (pat) { T.used += T.raw(pat).length; }); });
    return out;
  };
  /* Juntar: los pads de baterías y bancos que suenan en esos patrones, seguidos, 16 por pista; las pistas cromáticas, aparte. */
  V.packed = function (P, pats) {
    var all = V.tracks(P), chrom = all.filter(function (T) { return T.kind === 'chrom' && pats.some(function (p) { return T.raw(p).length; }); }), used = [];
    all.forEach(function (T) {
      if (T.kind !== 'drum') return; var on = {}; pats.forEach(function (pat) { T.raw(pat).forEach(function (n) { on[n.k] = 1; }); });
      T.pads.forEach(function (p) { if (on[36 + T.cellOf(p)]) used.push({ p: p, T: T, k: 36 + T.cellOf(p) }); });
    });
    var out = [];
    for (var i = 0; i < used.length; i += 16) (function (L, no) {
      var names = L.map(function (u) { return u.T.name; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
      out.push({ key: 'p' + no, name: names.length > 2 ? 'Pads ' + (no + 1) : names.join(' + '), kind: 'drum', pads: L.map(function (u) { return u.p; }), cellOf: function (p) { return L.findIndex(function (u) { return u.p === p; }); }, used: 1,
        raw: function (pat) { var o = []; L.forEach(function (u, c) { u.T.raw(pat).forEach(function (n) { if (n.k === u.k) o.push({ t: n.t, d: n.d, v: n.v, k: 36 + c }); }); }); return o; } });
    })(used.slice(i, i + 16), i / 16);
    return out.concat(chrom);
  };
  /* Propuesta: los 8 primeros patrones con notas y las 4 pistas que más suenan (en su orden); si no caben, juntando pads */
  V.suggest = function (P) {
    var pats = P.patterns.filter(function (p) { return has(P, p); }).slice(0, 8), all = V.tracks(P), on = all.filter(function (T) { return T.used; });
    if (!pats.length) pats = P.patterns.slice(0, 1); if (!on.length) on = all;
    var pack = on.length > 4 && V.packed(P, pats).length < on.length;
    return { pats: pats, tracks: on.slice().sort(function (a, b) { return b.used - a.used; }).slice(0, 4).map(function (T) { return T.key; }), pack: pack };
  };

  /* La muestra de un pad como suena en la app (sin nivel, panorama ni tono, que van en la celda) */
  async function bake(P, pad, bpm, maxSec) {
    await SPL.audio.preparePad(P, pad); if (!pad.buf) return null;
    var src = pad; if (SPL.stretch && SPL.stretch.on(pad)) src = SPL.stretch.voicePad(pad, bpm) || pad;
    var env = !pad.gate && !pad.loop && ((pad.attack | 0) > 0 || (pad.release | 0) > 0), st = (pad.pitch || 0) + (pad.fine || 0) / 100;
    var q = Object.assign({}, src, { id: 'x', stretch: null, level: M.LEVEL_DEF, pan: 0, mute: 0, gate: false, attack: env || pad.loop && !pad.gate ? pad.attack : 0, release: env ? pad.release : 0, pitch: env ? pad.pitch : 0, fine: env ? pad.fine : 0, ppBuf: null, ppKey: null });
    var F = q.buf.length, s = Math.max(0, q.start | 0), e = Math.min(F, q.end || F), sec = Math.max(1, e - s) / q.buf.sampleRate * (q.pingpong ? 2 : 1);
    if (q.loop) sec = Math.min(60, maxSec * Math.pow(2, st / 12) + 0.05); else { if (q.hold < 100) sec *= Math.max(1, q.hold) / 100; if (env) sec /= Math.pow(2, st / 12); }
    var ch = q.buf.numberOfChannels > 1 ? 2 : 1, oc = new OfflineAudioContext(ch, Math.max(64, Math.ceil(sec * SR)), SR), g = oc.createGain(); g.connect(oc.destination);
    var a = Object.assign({}, q); SPL.audio._playNote(oc, g, {}, a, 0, 0, null, 127, true);
    var b = await oc.startRendering();
    if (ch === 1) { var x = b.getChannelData(0); for (var i = 0; i < x.length; i++) x[i] *= Math.SQRT2; }   // un panorama centrado baja 3 dB una señal mono al bajarla a un canal
    return { data: new Uint8Array(await SPL.audio.encodeWav(b).arrayBuffer()), baked: env, sec: b.duration };
  }
  V._bake = bake;

  /* opts = { pats: [patrones, máx. 8], tracks: [claves de V.tracks, máx. 4], pack, dark, tempo } → { blob, name, … } */
  V.build = async function (P, opts, onStep) {
    if (!V.can()) throw new Error('Falta la pieza común del Move (sh-core.js)');
    var pats = opts.pats.slice(0, 8), list = opts.pack ? V.packed(P, pats) : V.tracks(P).filter(function (T) { return opts.tracks.indexOf(T.key) >= 0; }), warn = [], notes = 0;
    if (list.length > 4) { warn.push('El Move tiene 4 pistas: no caben ' + list.slice(4).map(function (T) { return '«' + T.name + '»'; }).join(', ')); list = list.slice(0, 4); }
    var bpms = {}; pats.forEach(function (p) { bpms[p.bpm] = (bpms[p.bpm] || 0) + 1; });
    var tempo = opts.tempo || Number(Object.keys(bpms).sort(function (a, b) { return bpms[b] - bpms[a]; })[0]) || 120, slow = pats.filter(function (p) { return Math.abs(p.bpm - tempo) > 0.01; });
    if (slow.length) warn.push('El Move lleva un solo tempo (' + SPL.fmtBpm(tempo) + '): ' + slow.map(function (p) { return p.id; }).join(', ') + ' tenían otro');
    if (P.plugins && P.plugins.length) warn.push('Las pistas de BassHead no van: el Move no carga plugins');
    var total = list.reduce(function (a, T) { return a + T.pads.length; }, 0), done = 0, used = {}, tracks = [];
    for (var ti = 0; ti < list.length; ti++) {
      var T = list[ti], per = pats.map(T.raw), cells = [], sampler = null;
      for (var pi = 0; pi < T.pads.length; pi++) {
        var p = T.pads[pi], cell = T.kind === 'drum' ? T.cellOf(p) : 0, mx = 0; if (onStep) onStep(++done, total, p.id);
        if (p.loop) per.forEach(function (L) { L.forEach(function (n) { if (T.kind === 'chrom' || n.k === 36 + cell) mx = Math.max(mx, n.d * 60 / tempo * (T.kind === 'chrom' ? Math.pow(2, Math.max(0, n.k - 60) / 12) : 1)); }); });
        var A = await bake(P, p, tempo, mx || 16); if (!A) { warn.push(p.bufErr || p.id + ': sin sonido'); continue; }
        var f = p.id + (cleanFile(p.name) ? ' ' + cleanFile(p.name) : ''), k = f, z = 2; while (used[k.toLowerCase()]) k = f + ' ' + z++; used[k.toLowerCase()] = 1;
        var db = M.levelDb(p.level), vol = isFinite(db) ? db : -36, st = A.baked ? 0 : p.pitch || 0, ct = A.baked ? 0 : p.fine || 0, hold = p.gate || p.loop;
        if (T.kind === 'drum') cells[cell] = { file: k + '.wav', data: A.data, name: p.name, vol: vol, pan: p.pan || 0, semi: st, cents: ct, choke: p.mute || null, gate: hold, attack: p.gate ? M.envSec(p.attack) : 0, release: Math.max(0.02, M.envSec(p.release)), dark: opts.dark ? 0.6 : 0 };
        else {
          sampler = { file: k + '.wav', data: A.data, root: 60 - st, cents: ct, vol: vol, attack: p.gate ? M.envSec(p.attack) : 0, release: Math.max(0.03, M.envSec(p.release)) };
          if (!hold) per = per.map(function (L, i) { L = L.slice().sort(function (a, b) { return a.t - b.t; }); return L.map(function (n, j) { var nx = L[j + 1] && L[j + 1].t > n.t + 1e-6 ? L[j + 1].t : pats[i].beats; return { t: n.t, k: n.k, v: n.v, d: Math.max(0.02, Math.min(nx - n.t, A.sec * tempo / 60 / Math.pow(2, (n.k - 60 + st) / 12))) }; }); });   // ONE SHOT: suena entera (o hasta la siguiente) aunque se suelte
        }
      }
      var clips = {}; per.forEach(function (L, i) { if (!L.length) return; notes += L.length; clips[i] = { name: pats[i].id, len: pats[i].beats, on: 0, notes: L.map(function (n) { return { noteNumber: n.k, startTime: n.t, duration: n.d, velocity: n.v }; }) }; });
      var first = Object.keys(clips).map(Number).sort(function (a, b) { return a - b; })[0]; if (first === 0) clips[0].on = 1;
      var t = { name: T.name, clips: clips, pan: sampler ? T.pads[0].pan || 0 : 0 }; if (sampler) t.sampler = sampler; else t.cells = cells; tracks.push(t);
    }
    if (!tracks.length) throw new Error('No hay ningún pad con sonido en lo que has elegido');
    var nm = M.cleanName(P.name), R = SH.move.build({ name: nm, folder: M.cleanName(SPL.app), tempo: tempo, scenes: pats.map(function (p) { return p.id; }), tracks: tracks }), u8 = SH.move.zip(R.files);
    return { blob: new Blob([u8], { type: 'application/octet-stream' }), name: nm + '.ablbundle', cols: pats.map(function (p) { return p.id; }), tracks: tracks.length, clips: tracks.reduce(function (a, t) { return a + Object.keys(t.clips).length; }, 0), notes: notes, fixed: R.fixed, warn: warn.concat(R.warn), tempo: tempo, bytes: u8.length };
  };
})();
