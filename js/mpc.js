/* Proyectos de la Akai MPC Sample (.xpj) ⇄ modelo de la app. COMÚN a MPC-Head y SP Live Head (se edita en sp-live-head).
 *
 * Formato (ellic-core de Melodee, MIT: src/melodee/shell/mpc_project.cpp, y la plantilla de un proyecto real que usa la
 * SampledHead App): el .xpj es gzip (a veces varios miembros seguidos) de 5 líneas de cabecera («ACVS», versión,
 * «SerialisableProjectData», «json», plataforma) y un JSON cuyo «data» tiene:
 *   tracks[]  · cada pista: name, program{type (0 batería, 1 keygroup, 6 audio, 8 submix, 9 salidas), mixable, padNoteMap.noteForPad
 *               {valueN: nota del pad N}, drum.instruments[128] (un instrumento por pad, sus capas en layersv[])}
 *   sequences[] · {key: n.º de secuencia 0–127, value: {name, bpm, lengthBars | lengthPulses, timeSignatureTrack, trackClipMaps:
 *               [[{key: nombre de la pista, value: {eventList: {events: [{type: 3 = nota, time (960 por negra), note: {note,
 *               velocity 0–1, length}}]}}}]]}}
 *   masterTempoEnabled, masterTempo, currentSequence.
 * Las muestras están en «<nombre>_[ProjectData]/» al lado del .xpj.
 *
 * En la app: cada pista de batería ocupa tantos bancos A–J como bancos A–H de la MPC use (pads con muestra o con notas).
 * Con una sola pista los bancos se llaman igual que en la MPC; con varias, «KIT 2 · A»… (P.bankLabels). Cada secuencia n es el
 * patrón de la casilla n (secuencia 1 = A01, 17 = B01) con su tempo. P.mpc guarda de dónde sale cada cosa (para volver a escribir).
 */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var X = SPL.mpc = {};
  var PPQ = 960, NOTE = 3;
  var MPC_BANKS = 'ABCDEFGH';

  function num(o, k, d) { var v = o ? o[k] : undefined; if (v === undefined || v === null || v === '') return d; var n = Number(v); return isFinite(n) ? n : d; }
  function flag(o, k, d) { var v = o ? o[k] : undefined; return v === undefined || v === null ? d : !!v; }
  function val0(o, d) { return num(o, 'value0', d); }

  /* ---------- el archivo ---------- */
  async function gunzipOne(u8) {
    var s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  /* Uno o varios miembros gzip seguidos (los kits y demos de fábrica: la cabecera en uno y el JSON en otro); o texto sin comprimir */
  X.fileText = async function (u8) {
    if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return new TextDecoder('utf-8').decode(u8);
    var parts = [], start = 0, guard = 0;
    while (start + 18 <= u8.length && guard++ < 16) {
      var next = 0;
      for (var k = start + 18; k + 2 < u8.length; k++) if (u8[k] === 0x1f && u8[k + 1] === 0x8b && u8[k + 2] === 8) {
        // un miembro acaba con su tamaño (4 bytes): solo es un corte si el siguiente empieza justo después
        try { await gunzipOne(u8.subarray(start, k)); next = k; break; } catch (e) { }
      }
      var member = await gunzipOne(next ? u8.subarray(start, next) : u8.subarray(start));
      parts.push(member);
      if (!next) break;
      start = next;
    }
    var n = 0; parts.forEach(function (p) { n += p.length; });
    var all = new Uint8Array(n), o = 0; parts.forEach(function (p) { all.set(p, o); o += p.length; });
    return new TextDecoder('utf-8').decode(all);
  };
  X.readDoc = async function (u8) {
    var text = await X.fileText(u8), lines = [], at = 0;
    for (var i = 0; i < 5; i++) { var e = text.indexOf('\n', at); if (e < 0) throw new Error('No es un proyecto de la MPC (.xpj): falta la cabecera'); lines.push(text.slice(at, e).replace(/\r$/, '')); at = e + 1; }
    if (lines[0] !== 'ACVS' || lines[2].indexOf('Serialisable') !== 0 || lines[3] !== 'json') throw new Error('No es un proyecto de la MPC (.xpj): cabecera «' + lines[0] + ' · ' + lines[2] + '»');
    var j = JSON.parse(text.slice(at));
    if (!j || !j.data) throw new Error('El proyecto de la MPC no tiene datos');
    return { head: lines, data: j.data, json: j };
  };
  X.isMelodee = function (u8) { return u8 && u8.length > 8 && String.fromCharCode.apply(null, u8.subarray(0, 8)) === 'MELODEE1'; };

  /* ---------- fuentes: zip, carpeta, archivos sueltos, la MPC (Melodee) ----------
     src = { name, xpj: Uint8Array, getSample: async (rutaEnProjectData) → Uint8Array | null, where } */
  function base(p) { return String(p || '').replace(/\\/g, '/').split('/').pop(); }
  function lower(p) { return String(p || '').toLowerCase(); }
  /* Proyecto de Melodee: «<nombre>.mldp» y sus muestras (en la tarjeta: «Melodee/Projects/<nombre> Samples/», o donde diga
     la ruta de cada muestra). files = [{ path (relativa a la carpeta del .mldp), get }]; se busca por ruta desde la tarjeta,
     por «<nombre> Samples/<archivo>» y por el nombre del archivo. */
  function melodeeSource(stem, where, mldp, files) {
    var byRel = {}, byName = {}, inSamples = {}, sdir = lower(stem + ' Samples/');
    files.forEach(function (f) {
      var l = lower(f.path.replace(/\\/g, '/')), b = lower(base(l));
      byRel[l] = f; if (l.indexOf(sdir) >= 0) inSamples[b] = f; if (!byName[b]) byName[b] = f;
    });
    return {
      name: stem, where: where, mldp: mldp,
      getSample: async function (cardPath) {
        var l = lower(String(cardPath).replace(/\\/g, '/')), b = lower(base(l)), f = null;
        Object.keys(byRel).some(function (k) { if (l === k || (l.length > k.length && l.slice(-k.length - 1) === '/' + k)) { f = byRel[k]; return true; } return false; });
        f = f || inSamples[b] || byName[b];
        return f ? await f.get() : null;
      }
    };
  }
  X.melodeeSource = melodeeSource;
  X.sourceFromZip = function (zip) {
    var names = Object.keys(zip.files).filter(function (n) { return !zip.files[n].dir; });
    var xpjs = names.filter(function (n) { return /\.xpj$/i.test(n) && !/\/\._/.test('/' + n); });
    if (!xpjs.length) {
      var mls = names.filter(function (n) { return /\.mldp$/i.test(n) && !/\/\._/.test('/' + n) && !/^__MACOSX\//.test(n); });
      if (!mls.length) return null;
      var ml = mls.sort(function (a, b) { return a.split('/').length - b.split('/').length; })[0];
      var mstem = base(ml).replace(/\.mldp$/i, ''), mdir = ml.slice(0, ml.length - base(ml).length);
      var real = names.filter(function (n) { return !/^__MACOSX\//.test(n) && !/\/\._/.test('/' + n); });
      return melodeeSource(mstem, 'zip', function () { return zip.file(ml).async('uint8array'); }, real.map(function (n) {
        return { path: n.slice(n.indexOf(mdir) === 0 ? mdir.length : 0), get: function () { return zip.file(n).async('uint8array'); } };
      }));
    }
    var xp = xpjs.sort(function (a, b) { return a.split('/').length - b.split('/').length; })[0];
    var stem = base(xp).replace(/\.xpj$/i, ''), dir = xp.slice(0, xp.length - base(xp).length);
    var dataDir = lower(dir + stem + '_[ProjectData]/');
    var byPath = {}, byName = {};
    names.forEach(function (n) { var l = lower(n); if (l.indexOf(dataDir) === 0) byPath[l.slice(dataDir.length)] = n; if (!byName[lower(base(n))]) byName[lower(base(n))] = n; });
    return {
      name: stem, where: 'zip',
      xpj: function () { return zip.file(xp).async('uint8array'); },
      getSample: async function (p) {
        var k = byPath[lower(String(p).replace(/\\/g, '/'))] || byPath[lower(base(p))] || byName[lower(base(p))];
        return k ? await zip.file(k).async('uint8array') : null;
      }
    };
  };
  X.sourceFromFiles = function (items) {
    items = Array.prototype.slice.call(items);
    var path = function (f) { return f.webkitRelativePath || f._path || f.name || ''; };
    var xpjs = items.filter(function (f) { return /\.xpj$/i.test(f.name || ''); });
    if (!xpjs.length) {
      var ml = items.filter(function (f) { return /\.mldp$/i.test(f.name || '') && !/^\._/.test(f.name || ''); })[0];
      if (!ml) return null;
      var mp = path(ml), mdir = mp.slice(0, mp.length - (ml.name || '').length);
      return melodeeSource(ml.name.replace(/\.mldp$/i, ''), 'carpeta', async function () { return new Uint8Array(await ml.arrayBuffer()); }, items.map(function (f) {
        var fp = path(f); return { path: fp.indexOf(mdir) === 0 ? fp.slice(mdir.length) : fp, get: async function () { return new Uint8Array(await f.arrayBuffer()); } };
      }));
    }
    var xf = xpjs.sort(function (a, b) { return path(a).split('/').length - path(b).split('/').length; })[0];
    var stem = xf.name.replace(/\.xpj$/i, ''), byName = {}, inData = {};
    items.forEach(function (f) {
      var p = lower(path(f)), b = lower(f.name || base(p));
      if (p.indexOf(lower(stem + '_[projectdata]/')) >= 0) inData[b] = f;
      if (!byName[b]) byName[b] = f;
    });
    return {
      name: stem, where: 'carpeta',
      xpj: async function () { return new Uint8Array(await xf.arrayBuffer()); },
      getSample: async function (p) { var f = inData[lower(base(p))] || byName[lower(base(p))]; return f ? new Uint8Array(await f.arrayBuffer()) : null; }
    };
  };

  /* ---------- nivel, tono y envolvente de la MPC ---------- */
  // volumen de la MPC (0–1; dB = 40·log10 v + 6; 0,7079 = 0 dB) → nivel de la MPC 0–127 (100 = 0 dB), como Melodee
  X.levelOfVolume = function (v) {
    if (!(v > 0)) return 0;
    var db = 40 * Math.log10(v) + 6;
    if (db >= 0) return Math.max(100, Math.min(127, Math.round(100 + db / 6 * 27)));
    return Math.max(1, Math.min(100, Math.round(100 * Math.pow(10, db / 37))));
  };
  X.volumeOfLevel = function (lv) {
    if (!lv) return 0;
    var db = lv >= 100 ? (lv - 100) / 27 * 6 : 37 * Math.log10(lv / 100);
    return Math.pow(10, (db - 6) / 40);
  };

  function soundingLayer(inst) {
    var L = inst && inst.layersv;
    if (L) for (var i = 0; i < L.length; i++) { var l = L[i]; if (flag(l, 'active', true) && l.sampleFile && !/[\/\\]$/.test(String(l.sampleFile))) return { layer: l, index: i }; }
    return null;
  }
  function clipOf(seq, trackName) {
    var maps = seq && seq.trackClipMaps;
    if (maps) for (var i = 0; i < maps.length; i++) {
      var arr = maps[i]; if (!Array.isArray(arr)) arr = [arr];
      for (var j = 0; j < arr.length; j++) if (arr[j] && String(arr[j].key) === String(trackName)) return arr[j].value;
    }
    return null;
  }
  function noteEvents(clip) {
    var ev = clip && clip.eventList && clip.eventList.events, out = [];
    if (!ev) return out;
    ev.forEach(function (e) {
      if (num(e, 'type', -1) !== NOTE || flag(e, 'muted', false)) return;
      var n = e.note || {}, key = num(n, 'note', -1);
      if (key < 0 || key > 127) return;
      out.push({ time: Math.max(0, num(e, 'time', 0)), key: key, vel: Math.max(1, Math.min(127, Math.round(num(n, 'velocity', 1) * 127))), len: Math.max(1, num(n, 'length', 240)) });
    });
    return out;
  }
  function seqLength(seq) {
    var ts = seq.timeSignatureTrack && seq.timeSignatureTrack.timeSignatures && seq.timeSignatureTrack.timeSignatures[0];
    var bpb = ts ? num(ts, 'beatsPerBar', 4) : 4, bl = ts ? num(ts, 'beatLength', PPQ) : PPQ;
    var pulses = num(seq, 'lengthPulses', 0);
    if (!pulses) pulses = num(seq, 'lengthBars', 2) * bpb * bl;
    var den = Math.round(4 * PPQ / bl); if ([2, 4, 8, 16].indexOf(den) < 0) den = 4;
    return { pulses: Math.max(PPQ / 4, pulses), tsNum: Math.max(1, Math.min(16, Math.round(bpb))), tsDen: den };
  }

  /* WAV de la tarjeta → pad (se decodifica a su frecuencia y se guarda en WAV de 16 bits) */
  async function setSample(pad, bytes, name) {
    var ab = await M.decode(bytes);
    M.setPadAudio(pad, ab, name);
  }

  /* ---------- el proyecto ---------- */
  X.decode = async function (src, opts) {
    opts = opts || {};
    if (src.mldp) return await SPL.melodee.decode(src, opts);
    SPL.step('MPC: leyendo ' + (src.name || 'proyecto') + '.xpj');
    var doc = await X.readDoc(await src.xpj()), d = doc.data;
    var tracks = d.tracks || [];
    var P = { v: 2, name: opts.name || src.name || 'Proyecto de la MPC', origin: 'MPC Sample', padOrder: 'bottom', pads: [], padById: {}, patterns: [], tracks: [], warnings: [], levelScale: 'mpc' };
    P.mpc = { version: doc.head[1], file: (src.name || '') + '.xpj', banks: {}, pads: {}, tracks: [] };

    // secuencias por número
    var seqs = [];
    (d.sequences || []).forEach(function (s, at) { var k = num(s, 'key', -1); if (k >= 0 && k < 160 && s.value) seqs.push({ n: k, v: s.value, at: at }); });
    seqs.sort(function (a, b) { return a.n - b.n; });

    // pistas de batería (y keygroup) con algo dentro
    var kits = [], audioTracks = 0, other = 0;
    tracks.forEach(function (t, ti) {
      var prog = t.program || {}, type = num(prog, 'type', 0), insts = prog.drum && prog.drum.instruments;
      if (type === 6) { if (seqs.some(function (s) { var c = clipOf(s.v, t.name); return c && c.eventList && (c.eventList.events || []).some(function (e) { return num(e, 'type', -1) === 4; }); })) audioTracks++; return; }
      if (!insts || !insts.length) return;                    // submixes y salidas
      var notes = seqs.some(function (s) { return noteEvents(clipOf(s.v, t.name)).length; });
      var sounds = insts.some(function (x) { return !!soundingLayer(x); });
      if (!notes && !sounds) return;
      kits.push({ t: t, ti: ti, type: type, insts: insts, prog: prog });
    });
    if (audioTracks) P.warnings.push(audioTracks + ' pista(s) de audio de la MPC no se han cargado (la app trabaja con pads).');
    if (!kits.length) P.warnings.push('El proyecto no tiene pistas de batería con sonidos o notas.');

    // bancos: cada pista ocupa los bancos de la MPC que usa; una sola pista = los mismos nombres
    var next = 0, many = kits.filter(function (k) { return k.type !== 1; }).length > 1;
    var appBank = {};                // 'ti:mpcBank' → letra de la app
    var lost = 0;
    kits.forEach(function (K, kn) {
      var noteOfPad = [], padOfNote = {};
      var nfp = K.prog.padNoteMap && K.prog.padNoteMap.noteForPad;
      for (var p = 127; p >= 0; p--) { var nt = nfp && nfp['value' + p] !== undefined ? num(nfp, 'value' + p, (36 + p) % 128) : (36 + p) % 128; noteOfPad[p] = nt; if (nt >= 0 && nt < 128) padOfNote[nt] = p; }
      K.padOfNote = padOfNote; K.noteOfPad = noteOfPad;
      if (K.type === 1) return;      // keygroup: más abajo, como pad cromático
      var used = {};
      K.insts.forEach(function (x, p) { if (p < 128 && soundingLayer(x)) used[p >> 4] = 1; });
      seqs.forEach(function (s) { noteEvents(clipOf(s.v, K.t.name)).forEach(function (e) { var p = padOfNote[e.key]; if (p != null) used[p >> 4] = 1; }); });
      Object.keys(used).map(Number).sort(function (a, b) { return a - b; }).forEach(function (mb) {
        var letter;
        if (!many) letter = M.BANKS[mb];
        else letter = next < M.BANKS.length ? M.BANKS[next] : null;
        next++;
        if (!letter) { lost++; return; }
        appBank[K.ti + ':' + mb] = letter;
        P.mpc.banks[letter] = { track: K.ti, bank: mb };
        if (many) (P.bankLabels = P.bankLabels || {})[letter] = (K.t.name || ('Pista ' + (kn + 1))) + ' · ' + MPC_BANKS[mb];
      });
    });
    if (lost) P.warnings.push(lost + ' banco(s) de la MPC no caben en los 10 bancos de la app y no se han cargado.');

    // pads
    var missing = [], decodeErr = [];
    for (var kn = 0; kn < kits.length; kn++) {
      var K = kits[kn], name = K.t.name;
      P.mpc.tracks.push({ json: K.ti, name: name, type: K.type });
      if (K.type === 1) {             // keygroup: su primer instrumento con muestra, como pad cromático en un banco libre
        var first = null; for (var q = 0; q < K.insts.length && !first; q++) if (soundingLayer(K.insts[q])) first = q;
        if (first == null) continue;
        var freeB = M.BANKS.filter(function (b) { return !P.mpc.banks[b]; })[0];
        if (!freeB) { lost++; continue; }
        P.mpc.banks[freeB] = { track: K.ti, keygroup: true }; (P.bankLabels = P.bankLabels || {})[freeB] = name + ' (keygroup)';
        K.kgPad = freeB + '01';
        await readPad(P, K, first, freeB + '01', src, missing, decodeErr);
        if (P.padById[K.kgPad]) { P.padById[K.kgPad].chromatic = true; P.padById[K.kgPad].gate = true; }
        continue;
      }
      for (var pi = 0; pi < Math.min(128, K.insts.length); pi++) {
        if (!soundingLayer(K.insts[pi])) continue;
        var L = appBank[K.ti + ':' + (pi >> 4)]; if (!L) continue;
        await readPad(P, K, pi, M.padLabel(L, pi & 15), src, missing, decodeErr);
      }
    }
    if (missing.length) P.warnings.push('Faltan ' + missing.length + ' muestra(s) en la carpeta «' + (src.name || '') + '_[ProjectData]»: ' + missing.slice(0, 8).join(', ') + (missing.length > 8 ? '…' : '') + '. Abre la carpeta del proyecto entera o su zip (el .xpj y su carpeta [ProjectData]).');
    if (decodeErr.length) P.warnings.push('No se pudieron leer: ' + decodeErr.join(', '));

    // secuencias → patrones
    var master = flag(d, 'masterTempoEnabled', false), mt = num(d, 'masterTempo', 120);
    var orphan = 0;
    seqs.forEach(function (s) {
      if (s.n >= M.BANKS.length * 16) return;
      var len = seqLength(s.v), id = M.padLabel(M.BANKS[s.n >> 4], s.n & 15);
      var pat = { id: id, bpm: Math.round(SPL.clamp(num(s.v, 'bpm', mt), 20, 300) * 100) / 100, tsNum: len.tsNum, tsDen: len.tsDen, beats: len.pulses / PPQ, clips: {} };
      if (s.v.name && !/^Sequence \d+$/i.test(s.v.name)) pat.name = String(s.v.name).slice(0, 32);
      pat.mpc = { at: s.at, n: s.n };
      kits.forEach(function (K) {
        noteEvents(clipOf(s.v, K.t.name)).forEach(function (e) {
          var t = (e.time % len.pulses) / PPQ, dd = e.len / PPQ;
          if (K.type === 1) {
            if (!K.kgPad || !P.padById[K.kgPad]) { orphan++; return; }
            var root = K.kgRoot != null ? K.kgRoot : 60;
            (pat.clips[K.kgPad] = pat.clips[K.kgPad] || []).push({ t: t, d: dd, v: e.vel, k: SPL.clamp(60 + e.key - root, 0, 127) });
            return;
          }
          var p = K.padOfNote[e.key]; if (p == null) { orphan++; return; }
          var L = appBank[K.ti + ':' + (p >> 4)]; if (!L) { orphan++; return; }
          var pad = P.padById[M.padLabel(L, p & 15)];
          if (pad && pad.chromatic) { (pat.clips[pad.id] = pat.clips[pad.id] || []).push({ t: t, d: dd, v: e.vel, k: 60 }); return; }
          (pat.clips[L] = pat.clips[L] || []).push({ t: t, d: dd, v: e.vel, k: M.padNote(p & 15) });
        });
      });
      Object.keys(pat.clips).forEach(function (k) { pat.clips[k].sort(function (a, b) { return a.t - b.t || a.k - b.k; }); });
      P.patterns.push(pat);
    });
    if (orphan) P.warnings.push(orphan + ' nota(s) de pads que no se han cargado se han quitado.');
    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    P.tempo = { banks: [mt, mt, mt, mt, mt, mt, mt, mt, mt, mt], project: Math.round(mt * 100) / 100, sel: master ? 'project' : 'bank', pats: {} };
    P.patterns.forEach(function (pt) { P.tempo.pats[pt.id] = pt.bpm; if (master) pt.bpm = P.tempo.project; });
    if (!P.patterns.length) { M.newPattern(P, 'A01', { bpm: mt, tsNum: 4, tsDen: 4 }); P.warnings.push('El proyecto no tiene secuencias: se ha creado A01 vacía.'); }
    var cur = num(d, 'currentSequence', 0);
    P.mpc.current = M.padLabel(M.BANKS[Math.min(M.BANKS.length - 1, cur >> 4)], cur & 15);
    M.tracks(P);
    SPL.step('MPC: ' + kits.length + ' pista(s), ' + P.pads.length + ' pad(s), ' + P.patterns.length + ' secuencia(s)');
    return P;
  };

  /* Color del pad: program.programPads (como las MPC: «Universal» = todos el mismo; «PadsFollowTrackColour» = el de la pista;
     si no, pads.valueN = 0xRRGGBB; 0 = sin color). Fuente: ellic-core (MIT), shell/mpc_project.cpp pad_colours_of(). */
  function padColorOf(prog, n) {
    var pp = prog && prog.programPads; if (!pp || typeof pp !== 'object') return null;
    if (flag(pp.PadsFollowTrackColour, 'value0', false)) return null;
    var v = flag(pp.Universal, 'value0', false) ? pp.universalPad : (pp.pads ? pp.pads['value' + n] : undefined);
    v = Number(v); return v > 0 ? (v & 0xFFFFFF) : null;
  }
  async function readPad(P, K, pi, id, src, missing, decodeErr) {
    var inst = K.insts[pi], sl = soundingLayer(inst), layer = sl.layer, slice = layer.sliceInfo || {};
    var syn = inst.synthSection || {}, amp = syn.ampEnvelope || {}, mix = inst.mixable || {};
    var file = String(layer.sampleFile || '').replace(/\\/g, '/');
    var bytes = null;
    try { bytes = await src.getSample(file.replace(/^\.\.\//, '')); } catch (e) { bytes = null; }
    var nm = String(layer.sampleName || base(file).replace(/\.[^.]+$/, '') || id);
    if (!bytes) { missing.push(base(file)); return; }
    var pad = M.newPad(P, id);
    try { await setSample(pad, bytes, nm); }
    catch (e) { decodeErr.push(base(file) + ' (' + (e.message || e) + ')'); M.removePad(P, id); return; }
    var fr = pad.frames;
    var s = Math.round(num(slice, 'Start', 0)), e = Math.round(num(slice, 'End', 0)), ls = Math.round(num(slice, 'LoopStart', 0));
    pad.start = SPL.clamp(s, 0, Math.max(0, fr - 1));
    pad.end = e > pad.start ? Math.min(fr, e + (e < fr ? 1 : 0)) : fr;           // End de la MPC = último fotograma que suena
    pad.loopTop = SPL.clamp(ls, pad.start, Math.max(pad.start, pad.end - 1));
    var noteOn = num(inst, 'triggerMode', 1) === 2 || !flag(amp.OneShot, 'value0', true);
    var loopMode = flag(layer, 'layerLoopModeOverridesSliceLoopMode', true) ? num(layer, 'loopMode', 0) : num(slice, 'LoopMode', 0);
    pad.gate = noteOn; pad.loop = loopMode !== 0;
    pad.reverse = num(layer, 'direction', 0) === 1;
    pad.level = X.levelOfVolume(num(mix, 'volume', 0.7079));
    pad.pan = SPL.clamp(Math.round((num(mix, 'pan', 0.5) - 0.5) * 100), -50, 50);
    pad.pitch = SPL.clamp(num(inst, 'coarseTune', 0) + num(layer, 'coarseTune', 0), -48, 48);
    pad.fine = SPL.clamp(num(inst, 'fineTune', 0) + num(layer, 'fineTune', 0), -99, 99);
    pad.mute = SPL.clamp(num(inst, 'whichMuteGroup', 0), 0, 16);
    // envolvente de la MPC (0–1): ATTACK y RELEASE a la escala de la app (127 = 3 s, aproximado); DECAY y SUSTAIN se guardan
    var A = val0(amp.Attack, 0), D = val0(amp.Decay, 0), Sus = val0(amp.Sustain, 1), R = val0(amp.Release, 0);
    pad.attack = SPL.clamp(Math.round(A * 127), 0, 127); pad.release = SPL.clamp(Math.round(R * 127), 0, 127); pad.hold = 100;
    pad.mpcEnv = { attack: A, decay: D, sustain: Sus, release: R, decayFromEnd: flag(amp.DecayFromEnd, 'value0', true) };
    var pc = padColorOf(K.prog, pi); if (pc != null) pad.color = pc;
    // Warp de la MPC (warpEnable + tempo de la muestra) → STRETCH; con warp la MPC Sample no aplica la afinación del pad (Padbangers, de oído)
    var we = inst.warpEnable; we = we && typeof we === 'object' ? we.value0 : we;
    var wt = Number(inst.tempo && typeof inst.tempo === 'object' ? inst.tempo.value0 : inst.tempo);
    if ((we === true || we === 'true' || we === 1) && wt > 0 && pad.sr) {
      var bts = (pad.end - pad.start) / pad.sr * wt / 60;
      if (bts > 0.05) { pad.stretch = { beats: Math.round(bts * 100) / 100 }; pad.pitch = 0; pad.fine = 0; }
    }
    pad.mpc = { track: K.ti, inst: pi, layer: sl.index, file: file };
    pad.vinyl = true;
    if (K.type === 1) K.kgRoot = num(layer, 'rootNote', 61) - 1;
  }

  /* ---------- modelo → proyecto de la MPC Sample (.xpj + carpeta «<nombre>_[ProjectData]») ----------
     Parte de la plantilla de un proyecto real de la MPC Sample (la misma que usa la SampledHead App: kit «KIT», Submix 1,
     salidas). La MPC Sample tiene un solo kit con 8 bancos A–H (128 pads) y 8 bancos de secuencias A–H (128), un compás para
     todas las secuencias y tempo por secuencia o común (Master Tempo). Los pads y patrones de los bancos I y J (SP) van a
     bancos libres; un pad cromático se reparte en copias del pad afinadas (como «16 Levels: Tune»). */
  X.TPL_B64 = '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';
  var HEAD = 'ACVS\n1.3.0.12\nSerialisableProjectData\njson\nLinux\n', tplCache = null;
  async function tpl() { if (!tplCache) tplCache = JSON.parse(new TextDecoder().decode(await gunzipOne(Uint8Array.from(atob(X.TPL_B64), function (c) { return c.charCodeAt(0); })))); return tplCache; }
  function F(x) { x = Number(x) || 0; var t = String(x); if (!/[.e]/.test(t)) t += '.0'; return '\u0001F' + t; }   // float con decimales, como los guarda la MPC
  function fileSafe(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w .+()-]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 40) || 'sample'; }
  X.fileSafe = fileSafe;
  var NOTE_EV = { version: 2, time: 0, type: 3, channel: 0, selected: false, muted: false, invented: false, note: { version: 1, note: 36, velocity: 1.0, length: 240, probability: 100, ratchet: 1 } };
  async function gzipBytes(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); }

  X.build = async function (P, opts) {
    opts = opts || {};
    var W = [], T = await tpl(), name = fileSafe(opts.name || P.name || 'Proyecto');
    if (SPL.stretch) P = await SPL.stretch.consolidate(P, W);
    P = M.inOrder(P, 'bottom');                                                   // la MPC: pad 1 abajo (cada pad en su sitio)                  // STRETCH: se consolida (la muestra va ya estirada al tempo)
    var MB = 'ABCDEFGH'.split(''), appB = M.BANKS;
    var D = JSON.parse(T.shell.split('@KIT@').join('KIT')), d = D.data, kit = d.tracks[0];
    var pads = P.pads.filter(M.hasSound);
    // bancos de pads de la app → bancos de la MPC
    var usedB = {}; pads.forEach(function (p) { usedB[p.bank] = 1; });
    P.patterns.forEach(function (pt) { Object.keys(pt.clips).forEach(function (k) { if (k.length === 1 && (pt.clips[k] || []).length) usedB[k] = 1; }); });
    var bmap = {}, freeMB = MB.filter(function (b) { return !usedB[b]; }), dropped = [];
    appB.forEach(function (b) { if (!usedB[b]) return; if (MB.indexOf(b) >= 0) bmap[b] = MB.indexOf(b); else { var f = freeMB.shift(); if (f) { bmap[b] = MB.indexOf(f); W.push('Los pads del banco ' + b + ' van al banco ' + f + ' (la MPC Sample solo tiene A–H).'); } else dropped.push(b); } });
    if (dropped.length) W.push('No caben en los bancos A–H de la MPC: los pads del banco ' + dropped.join(', ') + ' (se quitan con sus notas).');
    var slotOf = {}, takenSlots = {};
    pads.forEach(function (p) { if (bmap[p.bank] == null) return; var n = bmap[p.bank] * 16 + p.index; slotOf[p.id] = n; takenSlots[n] = 1; });
    // notas de cada banco usadas en pads sin muestra también ocupan su sitio
    P.patterns.forEach(function (pt) { Object.keys(pt.clips).forEach(function (k) { if (k.length !== 1 || bmap[k] == null) return; pt.clips[k].forEach(function (n) { var i = M.padIndexFromNote(n.k); if (i >= 0) takenSlots[bmap[k] * 16 + i] = 1; }); }); });
    // pads cromáticos: una copia afinada por cada tono que se toca (en huecos libres, primero en su banco)
    var tuned = {}, lostChrom = 0;
    function freeSlot(pref) { for (var k = 0; k < 128; k++) { var n = (pref * 16 + k) % 128; if (!takenSlots[n]) { takenSlots[n] = 1; return n; } } return -1; }
    pads.forEach(function (p) {
      if (!p.chromatic || slotOf[p.id] == null) return;
      var keys = {}; P.patterns.forEach(function (pt) { (pt.clips[p.id] || []).forEach(function (n) { keys[n.k] = 1; }); });
      Object.keys(keys).map(Number).forEach(function (k) {
        var semi = k - 60; if (!semi) { (tuned[p.id] = tuned[p.id] || {})[k] = slotOf[p.id]; return; }
        var n = freeSlot(bmap[p.bank]); if (n < 0) { lostChrom++; return; }
        (tuned[p.id] = tuned[p.id] || {})[k] = n;
      });
    });
    if (lostChrom) W.push(lostChrom + ' tono(s) de pads cromáticos no caben en los pads libres (se quitan sus notas).');
    var chromN = Object.keys(tuned).reduce(function (a, id) { return a + Object.keys(tuned[id]).filter(function (k) { return k != 60; }).length; }, 0);
    if (chromN) W.push('Los pads cromáticos se reparten en ' + chromN + ' copia(s) del pad afinadas (en la MPC Sample un kit no toca cromático).');
    // instrumentos y muestras
    var ins = []; for (var q = 0; q < 128; q++) ins.push(JSON.parse(T.empty));
    var pool = [], files = [], names = {};
    var srcScale = M.SCALE_ID;
    function inst(p, n, semi) {
      var x = JSON.parse(T.one), L = x.layersv[0], si = L.sliceInfo, amp = x.synthSection.ampEnvelope;
      var fname = names[p.id];
      L.sampleName = fname; L.sampleFile = fname + '.wav';
      si.Start = Math.max(0, p.start | 0); si.End = Math.max(si.Start, (p.end | 0) - 1); si.LoopStart = SPL.clamp(p.loopTop | 0, si.Start, si.End);
      L.layerLoopModeOverridesSliceLoopMode = true; L.loopMode = p.loop ? 1 : 0; si.LoopMode = p.loop ? 1 : 0;
      L.direction = p.reverse ? 1 : 0;
      x.coarseTune = SPL.clamp(Math.round((p.pitch | 0) + (semi || 0)), -36, 36); x.fineTune = SPL.clamp(p.fine | 0, -99, 99);
      x.whichMuteGroup = SPL.clamp(p.mute | 0, 0, 16);
      x.triggerMode = p.gate ? 2 : 0; amp.OneShot.value0 = !p.gate;
      var db = M.SCALES[srcScale].db(p.level == null ? M.LEVEL_DEF : p.level);
      x.mixable.volume = isFinite(db) ? Math.min(1, Math.pow(10, (db - 6) / 40)) : 0;
      x.mixable.pan = SPL.clamp(0.5 + (p.pan || 0) / 100, 0, 1);
      var E = p.mpcEnv;
      amp.Attack.value0 = E ? E.attack : (p.attack | 0) / 127;
      if (E) { amp.Decay.value0 = F(E.decay); amp.Sustain.value0 = F(E.sustain); amp.DecayFromEnd.value0 = !!E.decayFromEnd; }
      amp.Release.value0 = E ? E.release : (p.release | 0) / 127;
      if (typeof amp.Attack.value0 === 'number') amp.Attack.value0 = F(amp.Attack.value0);
      if (typeof amp.Release.value0 === 'number') amp.Release.value0 = F(amp.Release.value0);
      x.mixable.volume = F(x.mixable.volume); x.mixable.pan = F(x.mixable.pan);
      x.mixable.audioRoute.destination = n < 32 ? 1 : 2;
      ins[n] = x;
    }
    pads.forEach(function (p) {
      if (slotOf[p.id] == null) return;
      var base = fileSafe(p.name || p.id), nm = base, k = 2; while (names.__all && names.__all[nm.toLowerCase()]) nm = base + ' ' + k++;
      (names.__all = names.__all || {})[nm.toLowerCase()] = 1; names[p.id] = nm;
      files.push([name + '_[ProjectData]/' + nm + '.wav', p.data]);
      var mk = p.key ? (p.key.replace(/m$/, '') + (/m$/.test(p.key) ? ' Minor' : ' Major')) : 'C Major';      // tonalidad y BPM detectados (26.12.77)
      pool.push({ version: 1, name: nm, path: nm + '.wav', loadImpl: 0, metadata: { tempo: F(p.bpm > 0 ? p.bpm : 0), rootNote: 60, tune: F(0), key: mk } });
      inst(p, slotOf[p.id], 0);
      if (tuned[p.id]) Object.keys(tuned[p.id]).forEach(function (kk) { var n = tuned[p.id][kk]; if (n !== slotOf[p.id]) inst(p, n, Number(kk) - 60); });
    });
    d.samples = pool; kit.samples = JSON.parse(JSON.stringify(pool));
    ins.forEach(function (x, j) { if (x.mixable && x.mixable.audioRoute) x.mixable.audioRoute.destination = j < 32 ? 1 : 2; });   // como el proyecto original: pads 1–32 al Submix 1
    kit.program.drum.instruments = ins;
    /* Colores de los pads (26.12.62, informe del usuario: «se ponen todos en azul en la MPC»): programPads como la MPC y Melodee
       los leen (ellic-core pad_colours_of): Universal = false y pads.valueN = 0xRRGGBB del pad n (n = banco·16 + pad); los pads sin
       color propio y los vacíos, el color único que traía la plantilla (universalPad, el azul de siempre). */
    var pp = kit.program.programPads, cols = {};
    pads.forEach(function (p) {
      if (p.color == null || slotOf[p.id] == null) return;
      cols[slotOf[p.id]] = p.color & 0xFFFFFF;
      if (tuned[p.id]) Object.keys(tuned[p.id]).forEach(function (kk) { cols[tuned[p.id][kk]] = p.color & 0xFFFFFF; });   // copias afinadas: el mismo color
    });
    if (pp && Object.keys(cols).length) {
      var def = Number(pp.universalPad) || 0; pp.Universal = { value0: false }; pp.PadsFollowTrackColour = { value0: false };
      pp.pads = pp.pads || {}; for (var c = 0; c < 128; c++) pp.pads['value' + c] = cols[c] != null ? cols[c] : def;
    }
    var nfp = kit.program.padNoteMap && kit.program.padNoteMap.noteForPad;
    function noteOf(n) { var v = nfp && nfp['value' + n]; return v != null ? Number(v) : (36 + n) % 128; }
    // secuencias
    var base0 = d.sequences[0], seqs = [], pmap = {}, usedS = {};
    P.patterns.forEach(function (pt) { usedS[pt.id[0]] = 1; });
    var freeS = MB.filter(function (b) { return !usedS[b]; }), lostSeq = 0, ts = {};
    P.patterns.forEach(function (pt) {
      var b = pt.id[0]; if (!(b in pmap)) { if (MB.indexOf(b) >= 0) pmap[b] = b; else { pmap[b] = freeS.shift() || null; if (pmap[b]) W.push('Los patrones del banco ' + b + ' van al banco de secuencias ' + pmap[b] + '.'); } }
      if (!pmap[b]) { lostSeq++; return; }
      var key = MB.indexOf(pmap[b]) * 16 + Number(pt.id.slice(1)) - 1;
      var s = JSON.parse(JSON.stringify(base0)), v = s.value; s.key = key;
      var pulses = Math.max(240, Math.round(pt.beats * PPQ)), bpb = pt.tsNum || 4, bl = Math.round(4 * PPQ / (pt.tsDen || 4));
      ts[bpb + '/' + (pt.tsDen || 4)] = 1;
      v.name = pt.name || ('Sequence ' + String(key + 1).padStart(2, '0'));
      v.bpm = F(Math.round(pt.bpm * 100) / 100);
      v.lengthBars = Math.max(1, Math.round(pulses / (bpb * bl))); v.loopStartBar = 0; v.loopEndBar = v.lengthBars;
      v.lengthPulses = pulses; v.loopStartPulses = 0; v.loopEndPulses = pulses;
      v.timeSignatureTrack.timeSignatures = [{ beatsPerBar: bpb, beatLength: bl, barStart: 0 }];
      v.trackClipMaps.forEach(function (arr) { (Array.isArray(arr) ? arr : [arr]).forEach(function (c) { if (!c || !c.value) return; c.value.endPulses = pulses; c.value.loopEndPulses = pulses; if (c.value.eventList) c.value.eventList.events = []; }); });
      var clip = clipOf(v, 'KIT'), ev = [];
      Object.keys(pt.clips).forEach(function (k) {
        (pt.clips[k] || []).forEach(function (n) {
          var slot = -1;
          if (k.length === 1) { if (bmap[k] == null) return; var i = M.padIndexFromNote(n.k); if (i < 0) return; slot = bmap[k] * 16 + i; }
          else { if (tuned[k] && tuned[k][n.k] != null) slot = tuned[k][n.k]; else if (slotOf[k] != null && !(P.padById[k] && P.padById[k].chromatic)) slot = slotOf[k]; }
          if (slot < 0) return;
          var e = JSON.parse(JSON.stringify(NOTE_EV));
          e.time = Math.max(0, Math.round(n.t * PPQ)); e.note.note = noteOf(slot); e.note.velocity = F(Math.round(SPL.clamp(n.v, 1, 127) / 127 * 10000) / 10000); e.note.length = Math.max(1, Math.round(n.d * PPQ));
          ev.push(e);
        });
      });
      ev.sort(function (a, b) { return a.time - b.time || a.note.note - b.note.note; });
      if (clip && clip.eventList) clip.eventList.events = ev;
      seqs.push(s);
    });
    if (lostSeq) W.push(lostSeq + ' patrón(es) no caben en los 8 bancos de secuencias de la MPC (se quitan).');
    if (Object.keys(ts).length > 1) W.push('En la MPC Sample todas las secuencias tienen el mismo compás; este proyecto tiene varios (' + Object.keys(ts).join(', ') + '): se guardan así, pero la MPC puede igualarlos.');
    if (!seqs.length) seqs.push(base0);
    seqs.sort(function (a, b) { return a.key - b.key; });
    d.sequences = seqs;
    var TT = M.ensureTempo(P);
    d.masterTempoEnabled = TT.sel === 'project'; d.masterTempo = F(Math.round((TT.project || 120) * 100) / 100);
    d.currentSequence = seqs[0].key;
    var text = HEAD + JSON.stringify(D).replace(/"\\u0001F(-?\d+(?:\.\d+)?(?:e-?\d+)?)"/g, '$1').replace(/"\\u0001I(-?\d+)"/g, '$1');
    var xpj = await gzipBytes(new TextEncoder().encode(text));
    files.unshift([name + '.xpj', xpj]);
    return { name: name, files: files, warnings: W, pads: pads.length, sequences: seqs.length };
  };
  /* «Exportar como proyecto de la MPC Sample»: zip con la carpeta del proyecto (cópiala a MPC-Sample/Projects de la tarjeta) */
  X.exportZip = async function (P) {
    var r = await X.build(P), z = new JSZip();
    r.files.forEach(function (f) { z.file(r.name + '/' + f[0], f[1]); });
    return { blob: await z.generateAsync({ type: 'blob', compression: 'STORE' }), name: r.name + ' (MPC Sample).zip', warnings: r.warnings, built: r };
  };

  /* Formato «mpc» para las dos apps (MPC-Head y SP Live Head) */
  SPL.formats.mpc = {
    label: 'MPC Sample', single: /\.(xpj|mldp)$/i,
    fromZip: async function (zip, name) {
      var src = X.sourceFromZip(zip); if (!src) return null;
      SPL.step('Proyecto de la MPC Sample');
      return await X.decode(src, { name: src.name || String(name || '').replace(/\.zip$/i, '') });
    },
    fromFiles: async function (items, name) {
      var src = X.sourceFromFiles(items); if (!src) return null;
      return await X.decode(src, { name: src.name });
    }
  };
})();
