/* SP Live Head — lectura y escritura de proyectos de Ableton Live 12 (.als dentro de un .zip)
 *
 * Se entiende la estructura que genera el conversor SP-404MK2 → Live (una escena por patrón, un Drum Rack por banco,
 * un Sampler por pad cromático). El resto del .als se conserva intacto: al guardar solo se tocan notas, clips,
 * escenas (tempo/compás/nombre), modos de pad y el tempo principal.
 */
(function () {
  'use strict';
  var SH = window.SH;
  var A = SH.als = {};

  // ---------- utilidades DOM ----------
  function kids(el, tag) {
    var r = [];
    if (!el) return r;
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (!tag || c.tagName === tag) r.push(c);
    return r;
  }
  function sub(el, path) {
    var e = el, parts = path.split('/');
    for (var i = 0; i < parts.length; i++) {
      if (!e) return null;
      var f = null;
      for (var c = e.firstElementChild; c; c = c.nextElementSibling) if (c.tagName === parts[i]) { f = c; break; }
      e = f;
    }
    return e;
  }
  function val(el, path) { var e = path ? sub(el, path) : el; return e ? e.getAttribute('Value') : null; }
  function setVal(el, path, v) {
    var e = sub(el, path);
    if (!e) throw new Error('Falta el elemento «' + path + '» en el .als');
    e.setAttribute('Value', String(v));
    return e;
  }
  function fmt(x) { var s = x.toFixed(6).replace(/0+$/, '').replace(/\.$/, ''); return s === '' || s === '-0' ? '0' : s; }
  function boolStr(b) { return b ? 'true' : 'false'; }
  A.kids = kids; A.sub = sub; A.val = val; A.setVal = setVal; A.fmt = fmt; A.gunzip = gunzip; A.gzip = gzip;

  // ---------- gzip ----------
  async function gunzip(u8) {
    var s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  async function gzip(u8) {
    var s = new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  // ---------- correspondencia pad SP ⇄ nota de Live ----------
  // nota = 36 + 4*(3 - fila) + columna ; el pad 13 (índice 12) es la nota 36 (C1)
  A.padIndexFromNote = function (n) {
    var x = n - 36;
    if (x < 0 || x > 15) return -1;
    return (3 - Math.floor(x / 4)) * 4 + (x % 4);
  };
  A.noteFromPadIndex = function (i) { return 36 + 4 * (3 - Math.floor(i / 4)) + (i % 4); };

  // compás: id = 99·log2(den) + (num − 1)  (201 = 4/4, 200 = 3/4)
  function tsFromId(id) {
    id = Number(id);
    if (!isFinite(id)) return [4, 4];
    var di = Math.floor(id / 99);
    return [(id % 99) + 1, Math.pow(2, di)];
  }
  function tsToId(num, den) { return 99 * Math.round(Math.log2(den)) + (num - 1); }
  A.tsToId = tsToId;

  function patIdFromName(name) {
    var m = /^\s*([A-J])\s*(\d{1,2})(?!\d)/.exec(name || '');
    if (!m) return null;
    var n = Number(m[2]);
    if (n < 1 || n > 16) return null;
    return m[1] + String(n).padStart(2, '0');
  }
  A.patIdFromName = patIdFromName;
  A.cmpId = function (a, b) { return a < b ? -1 : a > b ? 1 : 0; };

  // ---------- apertura ----------
  A.open = async function (arrayBuffer, fileName) {
    SH.step('Leyendo el zip');
    var zip = await JSZip.loadAsync(arrayBuffer);
    var names = Object.keys(zip.files).filter(function (n) {
      return /\.als$/i.test(n) && !zip.files[n].dir && !/(^|\/)Backup\//i.test(n) && !/^__MACOSX\//.test(n) && !/(^|\/)\._/.test(n);
    });
    if (!names.length) throw new Error('El zip no contiene ningún archivo .als de Ableton Live (¿es el zip del proyecto?).');
    var alsPath = names[0];
    if (names.length > 1) {
      var best = -1;
      for (var i = 0; i < names.length; i++) {
        var sz = (zip.files[names[i]]._data && zip.files[names[i]]._data.uncompressedSize) || 0;
        if (sz > best) { best = sz; alsPath = names[i]; }
      }
    }
    SH.step('Descomprimiendo ' + alsPath);
    var raw = await zip.file(alsPath).async('uint8array');
    var xml = (raw[0] === 0x1f && raw[1] === 0x8b) ? await gunzip(raw) : raw;
    SH.step('Interpretando el XML (' + Math.round(xml.length / 1024) + ' KB)');
    var doc = new DOMParser().parseFromString(new TextDecoder('utf-8').decode(xml), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('El .als no es un XML válido de Live.');
    var proj = parse(doc, zip, alsPath, fileName);
    proj.otherAls = names.length - 1;
    return proj;
  };

  function colorFor(idx) {
    var i = Number(idx) || 0;
    return 'hsl(' + ((i * 47 + 20) % 360) + ' 62% 58%)';
  }

  function readMode(simplerOrSampler) {
    var n = simplerOrSampler;
    var loop = val(n, 'Player/LoopModulators/LoopOn/Manual') === 'true';
    var rev = val(n, 'Player/Reverse/Manual') === 'true';
    var mode;
    if (loop) mode = 'loop';
    else if (n.tagName === 'OriginalSimpler') {
      var pm = val(n, 'Globals/PlaybackMode');
      var sus = val(n, 'VolumeAndPan/OneShotEnvelope/SustainMode/Manual');
      mode = (pm === '1' && String(sus) === '0') ? 'oneshot' : 'gate';
    } else mode = 'gate';
    return { mode: mode, reverse: rev };
  }

  function readSample(node) {
    var part = node.getElementsByTagName('MultiSamplePart')[0];
    if (!part) return null;
    var ref = sub(part, 'SampleRef');
    return {
      rel: val(ref, 'FileRef/RelativePath') || val(ref, 'FileRef/Path') || '',
      path: val(ref, 'FileRef/Path') || '',
      start: Number(val(part, 'SampleStart')) || 0,
      end: Number(val(part, 'SampleEnd')) || 0,
      frames: Number(val(ref, 'DefaultDuration')) || 0,
      sr: Number(val(ref, 'DefaultSampleRate')) || 44100
    };
  }

  function parse(doc, zip, alsPath, fileName) {
    var live = doc.getElementsByTagName('LiveSet')[0];
    if (!live) throw new Error('No se encuentra «LiveSet» en el .als.');
    var P = {
      name: (fileName || alsPath).replace(/\.zip$/i, ''),
      alsPath: alsPath, zip: zip, doc: doc, live: live,
      pads: [], padById: {}, tracks: [], patterns: [],
      warnings: [], removed: [],
      nextPointee: Number(val(live, 'NextPointeeId')) || 30000,
      mainBpm: Number(val(live, 'MainTrack/DeviceChain/Mixer/Tempo/Manual')) || 120,
      clipTemplate: null
    };
    var scenes = kids(sub(live, 'Scenes'), 'Scene');
    var tr = kids(sub(live, 'Tracks'));

    // plantilla de clip (antes de tocar nada)
    var c0 = live.getElementsByTagName('MidiClip')[0];
    if (c0) P.clipTemplate = c0.cloneNode(true);

    // ---- pistas ----
    tr.forEach(function (node, ti) {
      var name = val(node, 'Name/EffectiveName') || ('Pista ' + (ti + 1));
      if (node.tagName !== 'MidiTrack') { P.warnings.push('Pista «' + name + '» (' + node.tagName + ') no se edita: se conserva tal cual.'); return; }
      var color = val(node, 'Color');
      var slotList = sub(node, 'DeviceChain/MainSequencer/ClipSlotList');
      var drum = node.getElementsByTagName('DrumGroupDevice')[0];
      var ms = node.getElementsByTagName('MultiSampler')[0];
      var T = { idx: P.tracks.length, node: node, name: name, color: color, css: colorFor(color), slotList: slotList, kind: null, bank: null, padId: null };
      if (drum) {
        T.kind = 'drum';
        var mb = /Banco\s+([A-J])/i.exec(name);
        T.bank = mb ? mb[1].toUpperCase() : null;
        kids(sub(drum, 'Branches'), 'DrumBranch').forEach(function (br) {
          var simp = br.getElementsByTagName('OriginalSimpler')[0];
          if (!simp) { P.warnings.push('Un pad de «' + name + '» no usa Simpler: se conserva sin editar.'); return; }
          var note = 128 - Number(val(br, 'BranchInfo/ReceivingNote'));
          var pi = A.padIndexFromNote(note);
          if (pi < 0) { P.warnings.push('Un pad de «' + name + '» está fuera de la rejilla de 16 pads (nota ' + note + ').'); return; }
          var bname = val(br, 'Name/EffectiveName') || '';
          var m = /^([A-J])(\d{1,2})\s*(.*)$/.exec(bname);
          var bank = (m ? m[1] : T.bank) || 'A';
          if (!T.bank) T.bank = bank;
          var id = SH.padLabel(bank, pi);
          var md = readMode(simp);
          var pad = P.padById[id] || newPad(P, id, bank, pi);
          pad.name = (m ? m[3] : bname) || id;
          pad.simpler = simp; pad.branch = br; pad.sample = readSample(simp);
          pad.mode = md.mode; pad.reverse = md.reverse;
        });
      } else if (ms) {
        T.kind = 'chrom';
        var mm = /^([A-J])(\d{1,2})\s*(.*)$/.exec(name);
        if (!mm) { P.warnings.push('La pista «' + name + '» (Sampler) no tiene nombre de pad SP: se conserva sin editar.'); return; }
        var pidx = Number(mm[2]) - 1;
        if (pidx < 0 || pidx > 15) { P.warnings.push('La pista «' + name + '» tiene un pad fuera de 1–16.'); return; }
        var cid = SH.padLabel(mm[1], pidx);
        T.bank = mm[1]; T.padId = cid;
        var cpad = P.padById[cid] || newPad(P, cid, mm[1], pidx);
        var md2 = readMode(ms);
        cpad.chromNode = ms; cpad.chromTrack = T;
        if (!cpad.name) cpad.name = mm[3].replace(/\s*\(crom[aá]tico\)\s*$/i, '') || cid;
        if (!cpad.sample) cpad.sample = readSample(ms);
        if (!cpad.simpler) { cpad.mode = md2.mode; cpad.reverse = md2.reverse; }
        cpad.chromatic = true;
      } else {
        P.warnings.push('La pista «' + name + '» no es un Drum Rack ni un Sampler: se conserva sin editar.');
        return;
      }
      if (!slotList) { P.warnings.push('La pista «' + name + '» no tiene lista de clips.'); return; }
      P.tracks.push(T);
    });

    // ---- patrones (una escena = un patrón) ----
    var used = {}, pending = [];
    scenes.forEach(function (sc, si) {
      var name = val(sc, 'Name') || '';
      if (name === '(vacia)') { P.fillers = (P.fillers || 0) + 1; return; }   // escena de relleno (Live necesita ≥ 2): no es un patrón
      var tempoOn = val(sc, 'IsTempoEnabled') === 'true';
      var tsOn = val(sc, 'IsTimeSignatureEnabled') === 'true';
      var ts = tsOn ? tsFromId(val(sc, 'TimeSignatureId')) : [4, 4];
      var pat = {
        id: null, node: sc, sceneName: name,
        bpm: tempoOn ? Number(val(sc, 'Tempo')) : P.mainBpm,
        tsNum: ts[0], tsDen: ts[1], beats: 0, clips: {}, isNew: false
      };
      var pid = patIdFromName(name);
      if (pid && !used[pid]) { pat.id = pid; used[pid] = true; } else pending.push(pat);
      // clips
      var maxLen = 0;
      P.tracks.forEach(function (T) {
        var slot = kids(T.slotList, 'ClipSlot')[si];
        var clip = slot ? sub(slot, 'ClipSlot/Value/MidiClip') : null;
        var notes = [];
        if (clip) {
          var len = Number(val(clip, 'Loop/LoopEnd')) - (Number(val(clip, 'Loop/LoopStart')) || 0);
          if (!(len > 0)) len = Number(val(clip, 'CurrentEnd')) || 0;
          if (len > maxLen) maxLen = len;
          if ((Number(val(clip, 'Loop/LoopStart')) || 0) !== 0) P.warnings.push('El clip de «' + T.name + '» en «' + name + '» empieza el bucle fuera de 0: se interpreta desde 0.');
          kids(sub(clip, 'Notes/KeyTracks'), 'KeyTrack').forEach(function (kt) {
            var key = Number(val(kt, 'MidiKey'));
            kids(sub(kt, 'Notes'), 'MidiNoteEvent').forEach(function (ne) {
              if (ne.getAttribute('IsEnabled') === 'false') return;
              notes.push({ t: Number(ne.getAttribute('Time')), d: Number(ne.getAttribute('Duration')), v: Number(ne.getAttribute('Velocity')) || 100, k: key });
            });
          });
        }
        pat.clips[T.idx] = notes;
      });
      pat.beats = maxLen;
      P.patterns.push(pat);
    });
    // escenas sin nombre de patrón SP → huecos libres en orden
    var free = [];
    SH.BANKS.forEach(function (b) { for (var i = 1; i <= 16; i++) { var id = b + String(i).padStart(2, '0'); if (!used[id]) free.push(id); } });
    pending.forEach(function (p) { p.id = free.shift() || null; if (p.id) used[p.id] = true; });
    P.patterns = P.patterns.filter(function (p) {
      if (!p.id) { P.warnings.push('Hay más de 160 escenas: las sobrantes no se muestran (se conservan).'); return false; }
      return true;
    });
    P.patterns.forEach(function (p) {
      var bpb = p.tsNum * 4 / p.tsDen;
      if (!(p.beats > 0)) p.beats = bpb * 2;
    });
    P.pads.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    return P;
  }

  function newPad(P, id, bank, idx) {
    var pad = { id: id, bank: bank, index: idx, name: '', sample: null, simpler: null, branch: null, chromNode: null, chromTrack: null,
      chromatic: false, mode: 'oneshot', reverse: false, dirty: false, buf: null, revBuf: null, bufErr: null };
    P.pads.push(pad); P.padById[id] = pad;
    return pad;
  }

  A.patternById = function (P, id) { for (var i = 0; i < P.patterns.length; i++) if (P.patterns[i].id === id) return P.patterns[i]; return null; };
  A.beatsPerBar = function (p) { return p.tsNum * 4 / p.tsDen; };

  // ---------- muestras ----------
  function dirOf(path) { var i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i + 1); }
  A.findSampleFile = function (P, sample) {
    if (!sample) return null;
    var base = dirOf(P.alsPath);
    var cands = [base + sample.rel, sample.rel, base + sample.path];
    for (var i = 0; i < cands.length; i++) { var f = P.zip.file(cands[i]); if (f) return f; }
    var bn = (sample.rel || sample.path).split('/').pop();
    var hit = null;
    P.zip.forEach(function (rp, f) { if (!hit && !f.dir && rp.split('/').pop() === bn) hit = f; });
    return hit;
  };

  // ---------- operaciones de estructura (patrones) ----------
  A.newPattern = function (P, id, like) {
    var src = like || P.patterns[0];
    var p = {
      id: id, node: null, sceneName: '', bpm: src ? src.bpm : P.mainBpm, tsNum: src ? src.tsNum : 4, tsDen: src ? src.tsDen : 4,
      beats: src ? src.beats : 8, clips: {}, isNew: true
    };
    P.tracks.forEach(function (T) { p.clips[T.idx] = []; });
    P.patterns.push(p);
    P.patterns.sort(function (a, b) { return A.cmpId(a.id, b.id); });
    return p;
  };

  A.deletePattern = function (P, p) {
    var i = P.patterns.indexOf(p);
    if (i >= 0) P.patterns.splice(i, 1);
    if (p.node) P.removed.push(p);
  };

  // ---------- guardado ----------
  function sceneNodes(P) { return kids(sub(P.live, 'Scenes'), 'Scene'); }
  function allSlotLists(P) { return Array.prototype.slice.call(P.live.getElementsByTagName('ClipSlotList')); }

  function emptySlotFrom(list) {
    var s0 = kids(list, 'ClipSlot')[0];
    if (!s0) return null;
    var t = s0.cloneNode(true);
    var v = sub(t, 'ClipSlot/Value');
    if (v) while (v.firstChild) v.removeChild(v.firstChild);
    return t;
  }

  function renumberSceneIds(P) {
    sceneNodes(P).forEach(function (s, i) { s.setAttribute('Id', String(i)); });
    allSlotLists(P).forEach(function (l) { kids(l, 'ClipSlot').forEach(function (s, i) { s.setAttribute('Id', String(i)); }); });
  }

  function removeSceneAt(P, idx) {
    var sc = sceneNodes(P)[idx];
    if (sc) sc.parentNode.removeChild(sc);
    allSlotLists(P).forEach(function (l) { var s = kids(l, 'ClipSlot')[idx]; if (s) l.removeChild(s); });
  }

  function insertSceneAt(P, idx, sceneTpl) {
    var scenes = sceneNodes(P);
    var parent = sub(P.live, 'Scenes');
    var node = sceneTpl.cloneNode(true);
    parent.insertBefore(node, scenes[idx] || null);
    allSlotLists(P).forEach(function (l) {
      var cur = kids(l, 'ClipSlot');
      var e = emptySlotFrom(l);
      if (!e) return;
      l.insertBefore(e, cur[idx] || null);
    });
    return node;
  }

  function isPtr(e) {
    var t = e.tagName;
    return e.hasAttribute('Id') && (t === 'Pointee' || /ModulationTarget$/.test(t) || /AutomationTarget$/.test(t) || t.indexOf('ControllerTargets') === 0);
  }
  A.isPtr = isPtr;
  function renumberPointees(P, root) {
    var n = P.nextPointee, map = {};
    var els = [root].concat(Array.prototype.slice.call(root.getElementsByTagName('*')));
    els.forEach(function (e) { if (isPtr(e)) { map[e.getAttribute('Id')] = n; e.setAttribute('Id', String(n)); n++; } });
    els.forEach(function (e) {
      if (e.tagName === 'PointeeId' && Object.prototype.hasOwnProperty.call(map, e.getAttribute('Value'))) e.setAttribute('Value', String(map[e.getAttribute('Value')]));
    });
    P.nextPointee = n;
  }

  function sampleSeconds(pad) {
    var s = pad.sample;
    if (!s) return 0;
    var fr = Math.max(1, (s.end - s.start) + 1);
    return fr / (s.sr || 44100);
  }

  // notas de un clip → lista limpia por tecla (sin duplicados, sin solapes en la misma tecla)
  function cleanNotes(notes, beats) {
    var per = {};
    notes.forEach(function (n) {
      if (n.t < 0 || n.t >= beats - 1e-6) return;
      (per[n.k] = per[n.k] || []).push({ t: n.t, d: Math.max(0.01, Math.min(n.d, beats - n.t)), v: SH.clamp(Math.round(n.v), 1, 127), k: n.k });
    });
    Object.keys(per).forEach(function (k) {
      var evs = per[k].sort(function (a, b) { return a.t - b.t; }), out = [];
      evs.forEach(function (e) {
        var last = out[out.length - 1];
        if (last && Math.abs(e.t - last.t) < 1e-6) return;
        if (last && last.t + last.d > e.t - 0.0005) last.d = Math.max(e.t - last.t - 0.0005, 0.01);
        out.push(e);
      });
      per[k] = out;
    });
    return per;
  }

  function writeClip(P, T, pat, notes, sceneIdx) {
    var slot = kids(T.slotList, 'ClipSlot')[sceneIdx];
    if (!slot) throw new Error('Falta la ranura de clip ' + (sceneIdx + 1) + ' en la pista «' + T.name + '».');
    var valEl = sub(slot, 'ClipSlot/Value');
    var clip = sub(valEl, 'MidiClip');
    if (!notes.length) { if (clip) valEl.removeChild(clip); return 0; }
    if (!clip) {
      if (!P.clipTemplate) throw new Error('El proyecto no tiene ningún clip MIDI que sirva de plantilla.');
      clip = P.clipTemplate.cloneNode(true);
      clip.setAttribute('Id', '0');
      renumberPointees(P, clip);
      valEl.appendChild(clip);
    }
    var L = pat.beats;
    setVal(clip, 'CurrentStart', 0); setVal(clip, 'CurrentEnd', fmt(L));
    setVal(clip, 'Loop/LoopStart', 0); setVal(clip, 'Loop/LoopEnd', fmt(L)); setVal(clip, 'Loop/OutMarker', fmt(L));
    setVal(clip, 'Loop/HiddenLoopStart', 0); setVal(clip, 'Loop/HiddenLoopEnd', fmt(L));
    setVal(clip, 'Name', pat.id + ' ' + SH.fmtBpm(pat.bpm) + ' BPM');
    if (T.color != null) setVal(clip, 'Color', T.color);
    var rts = sub(clip, 'TimeSignature/TimeSignatures/RemoteableTimeSignature');
    if (rts) { setVal(rts, 'Numerator', pat.tsNum); setVal(rts, 'Denominator', pat.tsDen); }

    var per = cleanNotes(notes, L);
    var nt = sub(clip, 'Notes'), kts = sub(nt, 'KeyTracks');
    while (kts.firstChild) kts.removeChild(kts.firstChild);
    var doc = P.doc, nid = 1, total = 0;
    Object.keys(per).map(Number).sort(function (a, b) { return a - b; }).forEach(function (key, ki) {
      var kt = doc.createElement('KeyTrack'); kt.setAttribute('Id', String(ki));
      var ne = doc.createElement('Notes'); kt.appendChild(ne);
      per[key].forEach(function (e) {
        var m = doc.createElement('MidiNoteEvent');
        m.setAttribute('Time', fmt(e.t)); m.setAttribute('Duration', fmt(e.d)); m.setAttribute('Velocity', String(e.v));
        m.setAttribute('OffVelocity', '64'); m.setAttribute('NoteId', String(nid++));
        ne.appendChild(m); total++;
      });
      var mk = doc.createElement('MidiKey'); mk.setAttribute('Value', String(key)); kt.appendChild(mk);
      kts.appendChild(kt);
    });
    var gen = sub(nt, 'NoteIdGenerator');
    if (gen && gen.hasAttribute('Value')) gen.setAttribute('Value', String(nid));
    return total;
  }

  function writePadMode(pad) {
    var nodes = [];
    if (pad.simpler) nodes.push(pad.simpler);
    if (pad.chromNode) nodes.push(pad.chromNode);
    nodes.forEach(function (n) {
      setVal(n, 'Player/Reverse/Manual', boolStr(pad.reverse));
      if (n.tagName === 'OriginalSimpler') {
        if (pad.mode === 'loop') {
          setVal(n, 'Globals/PlaybackMode', 0);
          setVal(n, 'Player/LoopModulators/LoopOn/Manual', 'true');
          setVal(n, 'VolumeAndPan/Envelope/ReleaseTime/Manual', '50.0000038');
        } else {
          setVal(n, 'Globals/PlaybackMode', 1);
          setVal(n, 'Player/LoopModulators/LoopOn/Manual', 'false');
          setVal(n, 'VolumeAndPan/OneShotEnvelope/SustainMode/Manual', pad.mode === 'gate' ? 1 : 0);
        }
      } else {
        setVal(n, 'Player/LoopModulators/LoopOn/Manual', boolStr(pad.mode === 'loop'));
      }
    });
    pad.dirty = false;
  }

  A.save = async function (P) {
    SH.step('Preparando el guardado');
    // 1) modos de pad
    P.pads.forEach(function (pad) { if (pad.dirty) writePadMode(pad); });

    // 2) estructura de escenas: borrar, insertar y completar a ≥ 2
    P.removed.forEach(function (p) {
      var i = sceneNodes(P).indexOf(p.node);
      if (i >= 0) removeSceneAt(P, i);
    });
    P.removed = [];
    var tplScene = sceneNodes(P)[0] ? sceneNodes(P)[0].cloneNode(true) : null;
    if (!tplScene) throw new Error('El proyecto no tiene escenas.');
    P.patterns.forEach(function (p) {
      if (p.node) return;
      var nodes = sceneNodes(P), idx = nodes.length;
      for (var i = 0; i < P.patterns.length; i++) {
        var q = P.patterns[i];
        if (q.node && A.cmpId(q.id, p.id) > 0) { idx = nodes.indexOf(q.node); break; }
      }
      p.node = insertSceneAt(P, idx, tplScene);
      p.isNew = false;
    });
    // Live se cierra con una sola escena (segfault en el hilo de audio): mínimo 2
    var fillers = 0;
    while (sceneNodes(P).length < 2) {
      var fn = insertSceneAt(P, sceneNodes(P).length, tplScene);
      setVal(fn, 'Name', '(vacia)'); setVal(fn, 'IsTempoEnabled', 'false'); setVal(fn, 'IsTimeSignatureEnabled', 'false');
      fillers++;
    }
    renumberSceneIds(P);

    // 3) escenas y clips de cada patrón
    var nodes2 = sceneNodes(P), notesTotal = 0;
    P.patterns.forEach(function (p) {
      var si = nodes2.indexOf(p.node);
      if (si < 0) throw new Error('Patrón ' + p.id + ' sin escena.');
      var sc = p.node;
      var ts = p.tsNum + '/' + p.tsDen;
      setVal(sc, 'Name', p.id + ' · ' + SH.fmtBpm(p.bpm) + ' BPM' + (ts === '4/4' ? '' : ' · ' + ts));
      setVal(sc, 'Tempo', fmt(p.bpm)); setVal(sc, 'IsTempoEnabled', 'true');
      setVal(sc, 'TimeSignatureId', tsToId(p.tsNum, p.tsDen)); setVal(sc, 'IsTimeSignatureEnabled', 'true');
      P.tracks.forEach(function (T) {
        var notes = p.clips[T.idx] || [];
        if (T.kind === 'chrom' && T.padId) {
          var pad = P.padById[T.padId];
          if (pad && pad.mode === 'oneshot' && pad.sample) {
            // one-shot cromático: cada nota dura lo que la muestra a su tono (el Sampler corta al soltar la nota)
            var sec = sampleSeconds(pad);
            notes = notes.map(function (n) {
              var d = sec * p.bpm / 60 / Math.pow(2, (n.k - 60) / 12);
              return { t: n.t, d: Math.max(0.01, Math.min(d, p.beats - n.t)), v: n.v, k: n.k };
            });
          }
        }
        notesTotal += writeClip(P, T, p, notes, si);
      });
    });

    // 4) tempo principal = tempo de la primera escena
    var first = P.patterns.slice().sort(function (a, b) { return nodes2.indexOf(a.node) - nodes2.indexOf(b.node); })[0];
    if (first) {
      var main = sub(P.live, 'MainTrack');
      var tm = sub(main, 'DeviceChain/Mixer/Tempo/Manual');
      if (tm) tm.setAttribute('Value', fmt(first.bpm));
      kids(sub(main, 'AutomationEnvelopes/Envelopes'), 'AutomationEnvelope').forEach(function (env) {
        if (val(env, 'EnvelopeTarget/PointeeId') === '8') kids(sub(env, 'Automation/Events'), 'FloatEvent').forEach(function (fe) { fe.setAttribute('Value', fmt(first.bpm)); });
      });
      P.mainBpm = first.bpm;
    }
    setVal(P.live, 'NextPointeeId', P.nextPointee);

    // 5) serializar y empaquetar
    SH.step('Serializando el .als');
    var xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(P.doc.documentElement) + '\n';
    var gz = await gzip(new TextEncoder().encode(xml));
    P.zip.file(P.alsPath, gz);
    SH.step('Generando el zip');
    var blob = await P.zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
    return { blob: blob, notes: notesTotal, scenes: nodes2.length, fillers: fillers };
  };
})();
