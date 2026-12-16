/* SP Live Head / MPC-Head · koala.js (común) — proyectos de Koala Sampler (.koala) → modelo de la app.
 *
 * Un .koala es un zip (lo mismo que exportan SampledHead App y CrazyHead; comprobado con «SAMPLED HEAD IS BACK-1» del usuario,
 * Koala 2.0.33 para Android):
 *   song.json              nombre, versión, pad elegido…
 *   sequence.json          bpm, beatsPerBar, swing y 32 secuencias: sequences[i].noteSequence.pattern = { numBars, notes[] }
 *                          nota = { num (pad 0–63), timeOffset (4096 por negra: 16 384 por compás de 4/4), start (0), length
 *                          (mismas unidades), vel (0–127), pitch (semitonos), chance (0–1), subPad (−1), pan }
 *   sampler/sampler.json   pads[] = { pad ("0"–"63"), sampleId, label, start, end (último fotograma), vol (lineal, 1 = 0 dB),
 *                          pan (0–1, 0,5 centro), pitch (semitonos), oneshot / looping / reverse / pingpong ("true"/"false"),
 *                          loopPoint, chokeGroup (0 = ninguno), attack / release (segundos), color ("#RRGGBB"), stretching… }
 *                          y samples[] = { id, metadata }
 *   sampler/<id>.wav       la muestra de cada pad
 * Banco = pad ÷ 16 (A–D); pad 1 = el primero de Koala. La secuencia i es el patrón i de la app (A01 = 1.ª). */
(function () {
  'use strict';
  var M = SPL.model;
  var X = SPL.koala = {};
  var TPQ = 4096;                       // pulsos de Koala por negra
  var bool = function (v) { return v === true || String(v).toLowerCase() === 'true'; };
  var base = function (p) { return String(p).split('/').pop(); };

  X.is = function (names) { return names.some(function (n) { return /(^|\/)sampler\/sampler\.json$/i.test(n); }); };

  // la carpeta del proyecto dentro del zip (el que tiene sampler/sampler.json)
  function rootOf(names) {
    var j = names.filter(function (n) { return /(^|\/)sampler\/sampler\.json$/i.test(n) && !/^__MACOSX\//.test(n); })
      .sort(function (a, b) { return a.length - b.length; })[0];
    return j == null ? null : j.slice(0, j.length - 'sampler/sampler.json'.length);
  }

  /* fuente: { name, json(rel), wav(id) } */
  function sourceFromZip(zip, name) {
    var names = Object.keys(zip.files), r = rootOf(names);
    if (r == null) return null;
    var low = {}; names.forEach(function (n) { low[n.toLowerCase()] = n; });
    var file = function (rel) { var n = low[(r + rel).toLowerCase()]; return n ? zip.file(n) : null; };
    return {
      name: name,
      json: async function (rel) { var f = file(rel); if (!f) return null; return JSON.parse(await f.async('string')); },
      wav: async function (id) {
        var f = file('sampler/' + id + '.wav') || file('sampler/' + id + '.aif') || file('sampler/' + id + '.flac');
        return f ? await f.async('uint8array') : null;
      }
    };
  }
  X.sourceFromZip = sourceFromZip;

  X.decode = async function (src, opts) {
    opts = opts || {};
    SPL.step('Koala: leyendo ' + (src.name || 'proyecto'));
    var song = (await src.json('song.json')) || {}, seq = (await src.json('sequence.json')) || {}, smp = await src.json('sampler/sampler.json');
    if (!smp || !Array.isArray(smp.pads)) throw new Error('No es un proyecto de Koala (falta sampler/sampler.json).');
    var name = String(song.name || opts.name || src.name || 'Proyecto de Koala').replace(/\.koala(?:[_ ]?\(?\d+\)?)?$/i, '');
    var P = { v: 2, name: name, origin: 'Koala', padOrder: 'top', pads: [], padById: {}, patterns: [], tracks: [], warnings: [], levelScale: M.SCALE_ID };
    P.koala = { version: song.version || '', platform: song.platform || '' };
    var BANKS = M.BANKS, max = BANKS.length * 16;

    // pads
    var lost = [], missing = [], decodeErr = [], stretched = [], muted = 0, byNum = {};
    var pads = smp.pads.slice().sort(function (a, b) { return Number(a.pad) - Number(b.pad); });
    for (var i = 0; i < pads.length; i++) {
      var x = pads[i], n = Number(x.pad);
      if (!(n >= 0) || x.type && x.type !== 'sample' || x.sampleId == null) continue;
      if (n >= max) { lost.push(n + 1); continue; }
      var bytes = await src.wav(x.sampleId);
      var label = String(x.label || ('Pad ' + (n + 1))).replace(/\.(wav|aiff?|flac|mp3|ogg)$/i, '');
      if (!bytes) { missing.push(label); continue; }
      var id = M.padLabel(BANKS[n >> 4], n & 15), pad = M.newPad(P, id);
      try { M.setPadAudio(pad, await M.decode(bytes), label); }
      catch (e) { decodeErr.push(label + ' (' + (e.message || e) + ')'); M.removePad(P, id); continue; }
      var fr = pad.frames;
      pad.start = SPL.clamp(Math.round(Number(x.start) || 0), 0, Math.max(0, fr - 1));
      var en = Number(x.end); pad.end = en > 0 ? Math.min(fr, Math.round(en) + 1) : fr;      // «end» = último fotograma que suena
      if (pad.end <= pad.start) pad.end = fr;
      pad.gate = !bool(x.oneshot); pad.loop = bool(x.looping); pad.reverse = bool(x.reverse); pad.pingpong = bool(x.pingpong);
      pad.loopTop = bool(x.hasLoopPoint) && Number(x.loopPoint) >= 0 ? SPL.clamp(Math.round(Number(x.loopPoint)), pad.start, Math.max(pad.start, pad.end - 1)) : pad.start;
      var vol = Number(x.vol); vol = isFinite(vol) ? vol : 1;
      pad.level = vol <= 0 ? 0 : M.dbLevel(20 * Math.log10(vol));
      var pn = Number(x.pan); pad.pan = isFinite(pn) ? SPL.clamp(Math.round((pn - 0.5) * 100), -50, 50) : 0;
      var pt = Number(x.pitch) || 0; pad.pitch = SPL.clamp(Math.round(pt), -24, 24); pad.fine = SPL.clamp(Math.round((pt - Math.round(pt)) * 100), -99, 99);
      var cg = Number(x.chokeGroup) || 0; pad.mute = cg > 0 ? cg : 0;
      pad.attack = SPL.clamp(Math.round((Number(x.attack) || 0) / 3 * 127), 0, 127);
      pad.release = SPL.clamp(Math.round((Number(x.release) || 0) / 3 * 127), 0, 127);
      var col = /^#?([0-9a-f]{6})$/i.exec(String(x.color || '')); if (col) pad.color = parseInt(col[1], 16);
      if (bool(x.stretching) && Number(x.stretchLength) > 0) { pad.stretch = { beats: Math.round(Number(x.stretchLength) * 100) / 100 }; stretched.push(id); }
      if (bool(x.muted)) muted++;
      pad.koala = { pad: n, sampleId: x.sampleId };
      byNum[n] = pad;
    }

    // secuencias → patrones (la i es el patrón i: A01…B16)
    var bpm = SPL.clamp(Number(seq.bpm) || 120, 20, 300), num = SPL.clamp(Number(seq.beatsPerBar) || 4, 1, 16);
    var S = Array.isArray(seq.sequences) ? seq.sequences : [], orphan = 0, tuned = {}, chance = 0, subPads = 0, autom = 0, offStart = 0;
    for (var q = 0; q < S.length && q < max; q++) {
      var s = S[q], pat0 = s && s.noteSequence && s.noteSequence.pattern, notes = pat0 && Array.isArray(pat0.notes) ? pat0.notes : [];
      if (s && s.parameterSequences && Object.keys(s.parameterSequences).length) autom++;
      if (!notes.length) continue;
      var bars = Math.max(1, Number(pat0.numBars) || 1), beats = bars * num, len = beats * TPQ;
      var pid = M.padLabel(BANKS[q >> 4], q & 15);
      var pat = { id: pid, bpm: Math.round(bpm * 100) / 100, tsNum: num, tsDen: 4, beats: beats, clips: {} };
      notes.forEach(function (e) {
        var pad = byNum[Number(e.num)]; if (!pad) { orphan++; return; }
        var tk = (Number(e.timeOffset) || 0); if (Number(e.start)) offStart++;
        tk = ((tk % len) + len) % len;
        var p = Number(e.pitch) || 0; if (p) tuned[pad.id] = 1;
        if (Number(e.chance) < 1) chance++;
        if (Number(e.subPad) >= 0) subPads++;
        (pat.clips[pad.id] = pat.clips[pad.id] || []).push({ t: tk / TPQ, d: Math.max(1, Number(e.length) || TPQ / 4) / TPQ, v: SPL.clamp(Math.round(Number(e.vel) || 100), 1, 127), k: M.padNote(pad.index), _p: Math.round(p) });
      });
      P.patterns.push(pat);
    }
    // notas con tono → pad cromático; las demás, al banco
    P.patterns.forEach(function (pat) {
      Object.keys(pat.clips).forEach(function (padId) {
        var list = pat.clips[padId], pad = P.padById[padId];
        if (tuned[padId]) { pad.chromatic = true; list.forEach(function (nt) { nt.k = SPL.clamp(60 + nt._p, 0, 127); }); }
        list.forEach(function (nt) { delete nt._p; });
      });
      Object.keys(pat.clips).forEach(function (padId) {
        var pad = P.padById[padId]; if (!pad || pad.chromatic) return;
        pat.clips[pad.bank] = (pat.clips[pad.bank] || []).concat(pat.clips[padId]); delete pat.clips[padId];
      });
      Object.keys(pat.clips).forEach(function (k) { pat.clips[k].sort(function (a, b) { return a.t - b.t || a.k - b.k; }); });
    });

    var W = P.warnings;
    if (lost.length) W.push(lost.length + ' pad(s) de Koala no caben en los ' + BANKS.length + ' bancos de la app: ' + lost.slice(0, 8).join(', ') + '.');
    if (missing.length) W.push('Faltan las muestras de ' + missing.length + ' pad(s): ' + missing.slice(0, 6).join(', ') + '.');
    if (decodeErr.length) W.push('No se pudieron leer: ' + decodeErr.join(', '));
    if (stretched.length) W.push('Pads con «Stretch» de Koala (' + stretched.join(', ') + '): pasan con STRETCH (se estiran al tempo; a Ableton con Warp; a la SP y la MPC, consolidados).');
    if (Object.keys(tuned).length) W.push(Object.keys(tuned).length + ' pad(s) tocados con tono por nota pasan a cromático.');
    if (orphan) W.push(orphan + ' nota(s) de pads sin sonido se han quitado.');
    if (chance) W.push(chance + ' nota(s) con probabilidad: aquí suenan siempre.');
    if (subPads) W.push(subPads + ' nota(s) de sub-pads (chop) de Koala: suenan con el pad entero.');
    if (autom) W.push('La automatización de ' + autom + ' secuencia(s) de Koala no se carga.');
    if (offStart) W.push(offStart + ' nota(s) con «start» distinto de 0 (sin confirmar qué significa): se usa su posición en la rejilla.');
    if (muted) W.push(muted + ' pad(s) silenciados en el mezclador de Koala: aquí suenan.');
    if (Number(seq.swing) > 0.01) W.push('El swing de Koala no se aplica a las notas.');
    W.push('Efectos de Koala (FX, EQ, buses, tono «tone») no se pasan.');

    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    var t = Math.round(bpm * 100) / 100;
    P.tempo = { banks: BANKS.map(function () { return t; }), project: t, sel: 'bank', pats: {} };
    P.patterns.forEach(function (pt) { P.tempo.pats[pt.id] = pt.bpm; });
    if (!P.patterns.length) { M.newPattern(P, 'A01', { bpm: t, tsNum: num, tsDen: 4 }); W.push('El proyecto no tiene secuencias con notas: se ha creado A01 vacío.'); }
    M.tracks(P);
    SPL.step('Koala: ' + P.pads.length + ' pad(s), ' + P.patterns.length + ' secuencia(s), ' + t + ' BPM');
    return P;
  };

  SPL.formats.koala = {
    label: 'Koala', single: /\.koala(?:[_ ]?\(?\d+\)?)?$/i,
    fromZip: async function (zip, name) {
      var names = Object.keys(zip.files), src = sourceFromZip(zip, String(name || '').replace(/\.(zip|koala(?:[_ ]?\(?\d+\)?)?)$/i, ''));
      if (!src) {                                                  // un zip con un .koala dentro
        var k = names.filter(function (n) { return /\.koala(?:[_ ]?\(?\d+\)?)?$/i.test(n) && !/^__MACOSX\//.test(n); })[0];
        if (!k) return null;
        src = sourceFromZip(await JSZip.loadAsync(await zip.file(k).async('uint8array')), base(k).replace(/\.koala(?:[_ ]?\(?\d+\)?)?$/i, ''));
        if (!src) return null;
      }
      return await X.decode(src, { name: src.name });
    },
    fromFiles: async function (items, name) {
      var one = items.length === 1 && /\.koala(?:[_ ]?\(?\d+\)?)?$/i.test(items[0].name || '');
      if (one) {
        var z = await JSZip.loadAsync(await items[0].arrayBuffer()), src = sourceFromZip(z, items[0].name.replace(/\.koala(?:[_ ]?\(?\d+\)?)?$/i, ''));
        if (!src) throw new Error('«' + items[0].name + '» no es un proyecto de Koala.');
        return await X.decode(src, { name: src.name });
      }
      // la carpeta de un .koala descomprimido
      var paths = items.map(function (f) { return f.webkitRelativePath || f.name; });
      var r = rootOf(paths), byPath = {}, byName = {};
      items.forEach(function (f, i) { byPath[paths[i].toLowerCase()] = f; byName[base(paths[i]).toLowerCase()] = byName[base(paths[i]).toLowerCase()] || f; });
      if (r == null && !(byName['sampler.json'] && byName['sequence.json'])) return null;          // sin rutas (algunos navegadores): por el nombre
      var get = function (rel) { return r != null ? byPath[(r + rel).toLowerCase()] : byName[base(rel).toLowerCase()]; };
      return await X.decode({
        name: ((r || '').replace(/\/$/, '').split('/').pop() || name || 'Koala'),
        json: async function (rel) { var f = get(rel); return f ? JSON.parse(await f.text()) : null; },
        wav: async function (id) { var f = get('sampler/' + id + '.wav'); return f ? new Uint8Array(await f.arrayBuffer()) : null; }
      }, {});
    }
  };
})();
