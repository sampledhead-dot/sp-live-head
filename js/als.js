/* SP Live Head — lectura de proyectos de Ableton Live 12 (.als dentro de un .zip) con la estructura que genera el
 * conversor SP-404MK2 → Live (una escena por patrón, un Drum Rack por banco, un Sampler por pad cromático).
 * El resultado se pasa al modelo de la app en live.js (SPL.live.importZip). Escribir: live.js (SPL.live.exportZip).
 */
(function () {
  'use strict';
  var SPL = window.SPL;
  var A = SPL.als = {};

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
  // (la de la máquina: en la MPC el pad 1 es la nota 36; antes se usaba siempre la de la SP y en MPC-Head los pads volvían de Live a otro sitio)
  A.padIndexFromNote = function (n) {
    if (SPL.model && SPL.model.padIndexFromNote) return SPL.model.padIndexFromNote(n);
    var x = n - 36;
    if (x < 0 || x > 15) return -1;
    return (3 - Math.floor(x / 4)) * 4 + (x % 4);
  };
  A.noteFromPadIndex = function (i) { return SPL.model && SPL.model.padNote ? SPL.model.padNote(i) : 36 + 4 * (3 - Math.floor(i / 4)) + (i % 4); };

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
    SPL.step('Leyendo el zip');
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
    SPL.step('Descomprimiendo ' + alsPath);
    var raw = await zip.file(alsPath).async('uint8array');
    var xml = (raw[0] === 0x1f && raw[1] === 0x8b) ? await gunzip(raw) : raw;
    SPL.step('Interpretando el XML (' + Math.round(xml.length / 1024) + ' KB)');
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
    // Live no tiene el enganche de la SP (LOOP sin GATE): un bucle en Live es GATE + LOOP (suena mientras dura la nota)
    var gate;
    if (loop) gate = true;
    else if (n.tagName === 'OriginalSimpler') {
      var pm = val(n, 'Globals/PlaybackMode');
      var sus = val(n, 'VolumeAndPan/OneShotEnvelope/SustainMode/Manual');
      gate = !(pm === '1' && String(sus) === '0');
    } else gate = true;
    return { gate: gate, loop: loop, reverse: rev };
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
      if (node.tagName === 'ReturnTrack' && /^BUS [12]$/.test(name)) return;    // buses de efectos exportados por la app
      if (node.tagName !== 'MidiTrack') { P.warnings.push('Pista «' + name + '» (' + node.tagName + ') no se edita: se conserva tal cual.'); return; }
      var color = val(node, 'Color');
      var slotList = sub(node, 'DeviceChain/MainSequencer/ClipSlotList');
      var drum = node.getElementsByTagName('DrumGroupDevice')[0];
      var ms = node.getElementsByTagName('MultiSampler')[0];
      var T = { idx: P.tracks.length, node: node, name: name, color: color, css: colorFor(color), slotList: slotList, kind: null, bank: null, padId: null };
      // canal (SP Live Head): «Baterías», «Bajo · A04 …»; sin canal: «Banco A», «A04 … (cromático)»
      // bus de efectos de la SP (exportado con buses): «Banco A · BUS 1», «Baterías · DRY»…
      var bm = / · (DRY|BUS 1|BUS 2)$/.exec(name);
      T.bus = bm ? ['DRY', 'BUS 1', 'BUS 2'].indexOf(bm[1]) : null;
      if (bm) name = name.slice(0, bm.index);
      var gm = /^(.+?) · /.exec(name);
      T.group = /^Banco\s+[A-J]$/i.test(name) ? '' : (gm ? gm[1] : (drum ? name : ''));
      T.noteMap = {};
      if (drum) {
        T.kind = 'drum';
        var mb = /^Banco\s+([A-J])$/i.exec(name);
        T.bank = mb ? mb[1].toUpperCase() : null;
        T.split = !!gm;
        kids(sub(drum, 'Branches'), 'DrumBranch').forEach(function (br) {
          var simp = br.getElementsByTagName('OriginalSimpler')[0];
          if (!simp) { P.warnings.push('Un pad de «' + name + '» no usa Simpler: se conserva sin editar.'); return; }
          var note = 128 - Number(val(br, 'BranchInfo/ReceivingNote'));
          var bname = val(br, 'Name/EffectiveName') || '';
          var m = /^([A-J])(\d{1,2})\s*(.*)$/.exec(bname);
          var pi = (T.group && m && Number(m[2]) >= 1 && Number(m[2]) <= 16) ? Number(m[2]) - 1 : A.padIndexFromNote(note);
          if (pi < 0) { P.warnings.push('Un pad de «' + name + '» está fuera de la rejilla de 16 pads (nota ' + note + ').'); return; }
          var bank = (m ? m[1] : T.bank) || 'A';
          if (!T.bank) T.bank = bank;
          var id = SPL.padLabel(bank, pi);
          T.noteMap[note] = id;
          var md = readMode(simp);
          var pad = P.padById[id] || newPad(P, id, bank, pi);
          pad.name = (m ? m[3] : bname) || id;
          pad.simpler = simp; pad.branch = br; pad.sample = readSample(simp);
          pad.gate = md.gate; pad.loop = md.loop; pad.reverse = md.reverse;
          pad.group = T.group || '';
          if (T.bus != null) pad.bus = T.bus;
        });
      } else if (ms) {
        T.kind = 'chrom';
        var mm = /^([A-J])(\d{1,2})\s*(.*)$/.exec(gm ? name.slice(gm[0].length) : name);
        if (!mm) { P.warnings.push('La pista «' + name + '» (Sampler) no tiene nombre de pad SP: se conserva sin editar.'); return; }
        var pidx = Number(mm[2]) - 1;
        if (pidx < 0 || pidx > 15) { P.warnings.push('La pista «' + name + '» tiene un pad fuera de 1–16.'); return; }
        var cid = SPL.padLabel(mm[1], pidx);
        T.bank = mm[1]; T.padId = cid;
        var cpad = P.padById[cid] || newPad(P, cid, mm[1], pidx);
        var md2 = readMode(ms);
        cpad.chromNode = ms; cpad.chromTrack = T;
        if (!cpad.name) cpad.name = mm[3].replace(/\s*\(crom[aá]tico\)\s*$/i, '') || cid;
        if (!cpad.sample) cpad.sample = readSample(ms);
        if (!cpad.simpler) { cpad.gate = md2.gate; cpad.loop = md2.loop; cpad.reverse = md2.reverse; }
        cpad.chromatic = true;
        cpad.group = T.group || '';
        if (T.bus != null) cpad.bus = T.bus;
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
    SPL.BANKS.forEach(function (b) { for (var i = 1; i <= 16; i++) { var id = b + String(i).padStart(2, '0'); if (!used[id]) free.push(id); } });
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
      chromatic: false, gate: false, loop: false, reverse: false, dirty: false, buf: null, revBuf: null, bufErr: null };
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

  function isPtr(e) {
    var t = e.tagName;
    return e.hasAttribute('Id') && (t === 'Pointee' || /ModulationTarget$/.test(t) || /AutomationTarget$/.test(t) || t.indexOf('ControllerTargets') === 0);
  }
  A.isPtr = isPtr;
})();
