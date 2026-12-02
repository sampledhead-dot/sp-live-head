/* SP Live Head — lectura de proyectos de SP-404MK2 (carpeta PROJECT_xxx: PADCONF.BIN, PTN/*.BIN, SMPL/*.SMP)
 * y generación del proyecto de Ableton Live 12 (misma lógica que el conversor sp404_to_als.py).
 *
 * Formato (ver «SP404MK2_formato_proyecto.md» en el proyecto):
 *  - PADCONF.BIN (big-endian): 'RFPD'; tempo de cada banco = u32 en 0x40+4·banco ÷ 200; 160 registros de pad de 172 B en 0xA0; nombres en 0x6C20.
 *  - PTN: registros de 8 bytes (b0 = ticks hasta el siguiente, b1 = 0x2F+pad, b3 = tecla cromática, b4 = velocidad, b6-7 = duración), 480 ppq.
 *  - SMP: 'RFWV', cabecera de 512 B, PCM 16 bit big-endian.
 */
(function () {
  'use strict';
  var SH = window.SH, A = SH.als;
  var Q = SH.sp = {};
  var NAMES = 'ABCDEFGHIJ';
  var kids = A.kids, sub = A.sub, setv = A.setVal, fmt = A.fmt;

  function padname(i) { return NAMES[Math.floor(i / 16)] + String(i % 16 + 1).padStart(2, '0'); }
  function padNote(idx) { var p = idx % 16; return 36 + 4 * (3 - Math.floor(p / 4)) + (p % 4); }
  function ascii(u8, a, b) {
    var s = '';
    for (var i = a; i < b && u8[i] !== 0; i++) s += u8[i] < 128 ? String.fromCharCode(u8[i]) : '�';
    return s.trim();
  }
  function cleanName(s) {
    s = s.replace(/[\\\/:*?"<>|]+/g, '_').replace(/^[ ._]+|[ ._]+$/g, '');
    return s.slice(0, 40) || 'sin_nombre';
  }

  // ---------- origen: zip o carpeta ----------
  // src = { files: { rutaRelativaEnMinúsculas: { path, read(): Promise<Uint8Array> } }, root: '' }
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
  function makeSource(list) {
    var pc = null;
    list.forEach(function (e) { if (/(^|\/)padconf\.bin$/i.test(e.path) && (!pc || e.path.length < pc.path.length)) pc = e; });
    if (!pc) return null;
    var root = pc.path.slice(0, pc.path.length - 'PADCONF.BIN'.length);
    var files = {};
    list.forEach(function (e) { if (e.path.toLowerCase().indexOf(root.toLowerCase()) === 0) files[e.path.slice(root.length).toLowerCase()] = e; });
    return { files: files, root: root };
  }

  // ---------- decodificador ----------
  function u32(dv, o) { return dv.getUint32(o, false); }

  function readPadconf(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8.length < 0x7B20 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'RFPD') throw new Error('PADCONF.BIN no es válido (no empieza por RFPD).');
    var hdr = [];
    for (var i = 0; i < 40; i++) hdr.push(u32(dv, i * 4));
    var pads = [];
    for (var idx = 0; idx < 160; idx++) {
      var w = [], o = 0xA0 + idx * 172;
      for (var k = 0; k < 43; k++) w.push(u32(dv, o + k * 4));
      pads.push({ idx: idx, pad: padname(idx), name: ascii(u8, 0x6C20 + idx * 24, 0x6C20 + (idx + 1) * 24), w: w });
    }
    return { proyecto: ascii(u8, 0x80, 0xA0), cab: hdr, pads: pads };
  }

  function convertSmp(u8) {
    if (u8.length < 512 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'RFWV') throw new Error('no es un .SMP de la SP-404MK2');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var sr = u32(dv, 8), ch = u32(dv, 12) || 1, bits = u32(dv, 16);
    var n = Math.floor((u8.length - 512) / 2) * 2;
    var wav = new Uint8Array(44 + n), o = new DataView(wav.buffer);
    function str(off, s) { for (var i = 0; i < s.length; i++) wav[off + i] = s.charCodeAt(i); }
    str(0, 'RIFF'); o.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
    o.setUint32(16, 16, true); o.setUint16(20, 1, true); o.setUint16(22, ch, true); o.setUint32(24, sr, true);
    o.setUint32(28, sr * ch * 2, true); o.setUint16(32, ch * 2, true); o.setUint16(34, 16, true);
    str(36, 'data'); o.setUint32(40, n, true);
    for (var i = 0; i < n; i += 2) { wav[44 + i] = u8[512 + i + 1]; wav[44 + i + 1] = u8[512 + i]; }   // big-endian → little-endian
    var frames = Math.floor(n / 2 / ch);
    return { wav: wav, audio: { sr: sr, canales: ch, bits: bits, frames: frames, seg: frames / sr } };
  }

  function readPtn(d) {
    var n = Math.floor(d.length / 8);
    if (n < 3) throw new Error('patrón demasiado corto');
    var flag = d[d.length - 4], bars = d[d.length - 8];
    var ticksBar = flag === 1 ? 1440 : 1920;
    var t = 0, notes = [], other = [];
    for (var i = 0; i < n - 2; i++) {
      var r = d.subarray(i * 8, i * 8 + 8), t0 = t;
      t += r[0];
      var b1 = r[1];
      if (b1 === 0x80) continue;
      if (b1 === 0x8D) other.push({ t: t0 });
      else if (b1 >= 0x2F && b1 < 0x2F + 160) notes.push({ t: t0, pad: b1 - 0x2F, dur: r[6] | (r[7] << 8), vel: r[4], b2: r[2], b3: r[3], b5: r[5] });
      else other.push({ t: t0 });
    }
    return { compases: bars, flag: flag, esperado: bars * ticksBar, t_final: t, eventos: notes, otros: other };
  }

  Q.decode = async function (src) {
    SH.step('Leyendo PADCONF.BIN');
    var pc = readPadconf(await src.files['padconf.bin'].read());
    var bpms = [];
    for (var b = 0; b < 10; b++) bpms.push(pc.cab[16 + b] / 200);
    var info = { proyecto: pc.proyecto || 'proyecto', bpms: bpms, pads: [], patrones: [], warnings: [] };
    var wavs = {};
    SH.step('Convirtiendo muestras (.SMP → WAV)');
    for (var i = 0; i < pc.pads.length; i++) {
      var p = pc.pads[i], w = p.w;
      if (w[0] === 0) continue;
      var bank = Math.floor(p.idx / 16) + 1, num = p.idx % 16 + 1;
      var key = ('smpl/BANK' + bank + '-' + String(num).padStart(2, '0') + '.smp').toLowerCase();
      var item = { pad: p.pad, idx: p.idx, nombre: p.name, w: w };
      var f = src.files[key];
      if (f) {
        try {
          var cv = convertSmp(await f.read());
          item.wav = p.pad + '_' + cleanName(p.name) + '.wav';
          item.audio = cv.audio;
          wavs[item.wav] = cv.wav;
        } catch (e) { info.warnings.push('Muestra ' + p.pad + ' no convertida: ' + e.message); }
      } else info.warnings.push('Falta la muestra ' + p.pad + ' (' + key.toUpperCase() + ').');
      info.pads.push(item);
    }
    SH.step('Leyendo patrones');
    var ptns = Object.keys(src.files).filter(function (k) { return /^ptn\/ptn\d+\.bin$/.test(k); }).sort();
    for (var j = 0; j < ptns.length; j++) {
      var k = parseInt(ptns[j].replace(/\D/g, ''), 10);
      try {
        var pt = readPtn(await src.files[ptns[j]].read());
        var q = { fichero: ptns[j].split('/').pop().toUpperCase(), pad_del_patron: padname(k - 1), bpm: bpms[Math.floor((k - 1) / 16)] };
        for (var x in pt) q[x] = pt[x];
        info.patrones.push(q);
        if (pt.otros.length) info.warnings.push('Patrón ' + q.pad_del_patron + ': ' + pt.otros.length + ' evento(s) sin descifrar (p. ej. Roll Set) no se han convertido.');
        if (pt.t_final !== pt.esperado) info.warnings.push('Patrón ' + q.pad_del_patron + ': la suma de tiempos (' + pt.t_final + ') no coincide con los compases del pie (' + pt.esperado + ').');
      } catch (e) { info.warnings.push('Patrón ' + ptns[j] + ' no leído: ' + e.message); }
    }
    return { info: info, wavs: wavs };
  };

  // ---------- generador de Live (port de sp404_to_als.py) ----------
  function desc(el, tag) { return el.getElementsByTagName(tag)[0] || null; }
  function setIn(el, tag, path, v) { var d = desc(el, tag); if (!d) throw new Error('Falta «' + tag + '» en la plantilla'); return setv(d, path, v); }
  function clone(e) { return e.cloneNode(true); }
  function ce(doc, tag, attrs) { var e = doc.createElement(tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }

  function setSample(owner, wavName, wavBytes, info, w) {
    var part = desc(owner, 'MultiSamplePart');
    var frames = info.frames, ch = info.canales;
    var end = w[2] ? Math.max(1, Math.min(frames, Math.floor((w[2] - 512) / (2 * ch)))) : frames;
    var fr = sub(part, 'SampleRef/FileRef');
    setv(fr, 'RelativePathType', 1);
    setv(fr, 'RelativePath', 'Samples/Imported/' + wavName);
    setv(fr, 'Path', 'Samples/Imported/' + wavName);
    setv(fr, 'OriginalFileSize', wavBytes.length);
    setv(fr, 'OriginalCrc', 0);
    var sr = sub(part, 'SampleRef');
    setv(sr, 'LastModDate', Math.floor(Date.now() / 1000));
    setv(sr, 'DefaultDuration', frames);
    setv(sr, 'DefaultSampleRate', info.sr);
    setv(part, 'SampleStart', 0);
    setv(part, 'SampleEnd', end - 1);
    ['SustainLoop', 'ReleaseLoop'].forEach(function (l) { setv(part, l + '/Start', 0); setv(part, l + '/End', end - 1); });
    return part;
  }

  function buildNotes(doc, clip, notes, toKey, ticks) {
    var per = {};
    notes.forEach(function (n) {
      var t = n.t % ticks, k = toKey(n);
      (per[k] = per[k] || []).push([t / 480, Math.max(n.dur, 1) / 480, Math.max(1, Math.min(127, n.vel))]);
    });
    var nt = sub(clip, 'Notes'), kts = sub(nt, 'KeyTracks');
    kids(kts).forEach(function (c) { kts.removeChild(c); });
    var nid = 1, total = 0;
    Object.keys(per).map(Number).sort(function (a, b) { return a - b; }).forEach(function (key, ki) {
      var evs = per[key].sort(function (a, b) { return a[0] - b[0]; }), clean = [];
      evs.forEach(function (e) {
        if (clean.length && Math.abs(e[0] - clean[clean.length - 1][0]) < 1e-6) return;
        var last = clean[clean.length - 1];
        if (last && last[0] + last[1] > e[0] - 0.0005) last[1] = Math.max(e[0] - last[0] - 0.0005, 0.01);
        clean.push(e);
      });
      var kt = ce(doc, 'KeyTrack', { Id: ki });
      var ne = ce(doc, 'Notes', {});
      kt.appendChild(ne);
      kts.appendChild(kt);
      clean.forEach(function (e) {
        ne.appendChild(ce(doc, 'MidiNoteEvent', { Time: fmt(e[0]), Duration: fmt(e[1]), Velocity: String(Math.round(e[2])), OffVelocity: '64', NoteId: nid }));
        nid++; total++;
      });
      kt.appendChild(ce(doc, 'MidiKey', { Value: key }));
    });
    var g = sub(nt, 'NoteIdGenerator');
    if (g && g.hasAttribute('Value')) g.setAttribute('Value', String(nid));
    return total;
  }

  function renumber(elems, start) {
    var n = start;
    elems.forEach(function (el) {
      var mp = {}, all = [el].concat(Array.prototype.slice.call(el.getElementsByTagName('*')));
      all.forEach(function (e) { if (A.isPtr(e)) { if (!(e.getAttribute('Id') in mp)) mp[e.getAttribute('Id')] = n; e.setAttribute('Id', String(n)); n++; } });
      all.forEach(function (e) { if (e.tagName === 'PointeeId' && (e.getAttribute('Value') in mp)) e.setAttribute('Value', String(mp[e.getAttribute('Value')])); });
    });
    return n;
  }

  Q.buildLive = async function (dec, opts) {
    opts = opts || {};
    var info = dec.info, wavs = dec.wavs;
    var name = opts.name || ('SP404 ' + cleanName(info.proyecto));
    var CERO = opts.cero || 5;
    SH.step('Preparando la plantilla de Live');
    var tplRaw = Uint8Array.from(atob(window.SH_TEMPLATE_B64), function (c) { return c.charCodeAt(0); });
    var xmlText = new TextDecoder('utf-8').decode(await A.gunzip(tplRaw));
    var doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('La plantilla interna de Live no es un XML válido.');
    var ls = doc.getElementsByTagName('LiveSet')[0];
    var tracks = sub(ls, 'Tracks'), tk = kids(tracks);
    var tDrum = clone(tk[2]), tSamp = clone(tk[1]);
    var brTpl = clone(desc(tDrum, 'DrumBranch'));
    var slotsTpl = kids(sub(tDrum, 'DeviceChain/MainSequencer/ClipSlotList'), 'ClipSlot');
    var slotEmpty = clone(slotsTpl[5]), slotClip = clone(slotsTpl[0]);
    var sceneTpl = clone(kids(sub(ls, 'Scenes'))[0]);
    kids(tracks).forEach(function (c) { tracks.removeChild(c); });

    var pads = {};
    info.pads.forEach(function (p) { if (p.wav) pads[p.idx] = p; });
    var pat = info.patrones;
    if (!pat.length) throw new Error('El proyecto no tiene patrones (carpeta PTN vacía): no hay nada que convertir.');
    var vals = {};
    pat.forEach(function (p) { p.eventos.forEach(function (e) { if (e.b3 && (e.pad in pads)) (vals[e.pad] = vals[e.pad] || {})[e.b3] = 1; }); });
    var chrom = Object.keys(vals).filter(function (i) { return Object.keys(vals[i]).length > 1; }).map(Number).sort(function (a, b) { return a - b; });
    var padIdx = Object.keys(pads).map(Number).sort(function (a, b) { return a - b; });
    var bset = {};
    padIdx.forEach(function (i) { if (chrom.indexOf(i) < 0) bset[Math.floor(i / 16)] = 1; });
    var banks = Object.keys(bset).map(Number).sort(function (a, b) { return a - b; });
    var nsc = Math.max(pat.length, 2);   // Live 12.4 se cierra con una sola escena: mínimo 2
    var colors = [10, 9, 6, 14, 25, 3], spec = [];

    banks.forEach(function (b, bi) {
      var tr = clone(tDrum), dev = desc(tr, 'DrumGroupDevice'), brs = sub(dev, 'Branches');
      kids(brs).forEach(function (c) { brs.removeChild(c); });
      padIdx.filter(function (i) { return Math.floor(i / 16) === b && chrom.indexOf(i) < 0; }).forEach(function (i, k) {
        var P0 = pads[i], w = P0.w, br = clone(brTpl);
        br.setAttribute('Id', String(k));
        var nm = padname(i) + ' ' + P0.nombre.replace(/"/g, '').trim().slice(0, 24);
        setv(br, 'Name/EffectiveName', nm); setv(br, 'Name/UserName', nm);
        setv(br, 'BranchInfo/ReceivingNote', 128 - padNote(i));
        setSample(br, P0.wav, wavs[P0.wav], P0.audio, w);
        if (w[15] === 1) setIn(br, 'OriginalSimpler', 'Player/Reverse/Manual', 'true');
        if (w[4] === 1) setIn(br, 'OriginalSimpler', 'VolumeAndPan/OneShotEnvelope/SustainMode/Manual', '1');
        if (w[5] === 2147483647) {
          setIn(br, 'OriginalSimpler', 'Globals/PlaybackMode', '0');
          setIn(br, 'OriginalSimpler', 'Player/LoopModulators/LoopOn/Manual', 'true');
          setIn(br, 'OriginalSimpler', 'VolumeAndPan/Envelope/ReleaseTime/Manual', '50.0000038');
        }
        setv(br, 'Color', colors[bi % colors.length]);
        brs.appendChild(br);
      });
      setv(tr, 'Name/EffectiveName', 'Banco ' + NAMES[b]); setv(tr, 'Name/UserName', 'Banco ' + NAMES[b]);
      setv(tr, 'Color', colors[bi % colors.length]);
      spec.push({ kind: 'drum', key: b, tr: tr });
    });

    chrom.forEach(function (i, ci) {
      var P0 = pads[i], w = P0.w, tr = clone(tSamp), ms = desc(tr, 'MultiSampler');
      var part = setSample(ms, P0.wav, wavs[P0.wav], P0.audio, w);
      setv(part, 'Name', P0.wav.slice(0, -4));
      setv(part, 'RootKey', 60);
      if (w[15] === 1) setv(ms, 'Player/Reverse/Manual', 'true');
      if (w[5] === 2147483647) setv(ms, 'Player/LoopModulators/LoopOn/Manual', 'true');
      var nm = padname(i) + ' ' + P0.nombre.replace(/"/g, '').trim().slice(0, 24) + ' (cromático)';
      setv(tr, 'Name/EffectiveName', nm); setv(tr, 'Name/UserName', nm);
      setv(tr, 'Color', colors[(banks.length + ci) % colors.length]);
      spec.push({ kind: 'chrom', key: i, tr: tr });
    });

    var totalNotes = 0;
    spec.forEach(function (S, ti) {
      var tr = S.tr;
      tr.setAttribute('Id', String(20 + ti));
      var sl = sub(tr, 'DeviceChain/MainSequencer/ClipSlotList');
      kids(sl).forEach(function (c) { sl.removeChild(c); });
      pat.forEach(function (p, si) {
        var ev = p.eventos, sel, toKey;
        if (S.kind === 'drum') {
          sel = ev.filter(function (e) { return Math.floor(e.pad / 16) === S.key && (e.pad in pads) && chrom.indexOf(e.pad) < 0; });
          toKey = function (e) { return padNote(e.pad); };
        } else {
          sel = ev.filter(function (e) { return e.pad === S.key; });
          toKey = function (e) { return 60 + (e.b3 - (133 + CERO - 1)); };
          var pw = pads[S.key].w;
          if (pw[4] !== 1 && pw[5] !== 2147483647) {   // ONE-SHOT cromático: cada nota dura lo que la muestra a su tono
            var au = pads[S.key].audio;
            var sec = Math.min(au.frames, Math.max(1, Math.floor((pw[2] - 512) / (2 * au.canales)))) / au.sr;
            sel = sel.map(function (e) {
              var d = Math.floor(sec * p.bpm / 60 * 480 / Math.pow(2, (toKey(e) - 60) / 12));
              return { t: e.t, pad: e.pad, vel: e.vel, b3: e.b3, dur: Math.min(d, Math.max(p.esperado - e.t, 1)) };
            });
          }
        }
        var slot;
        if (sel.length) {
          slot = clone(slotClip);
          slot.setAttribute('Id', String(si));
          var clip = sub(slot, 'ClipSlot/Value/MidiClip');
          clip.setAttribute('Id', '0');
          var L = p.esperado / 480;
          setv(clip, 'CurrentStart', 0); setv(clip, 'CurrentEnd', fmt(L));
          [['LoopStart', 0], ['LoopEnd', fmt(L)], ['OutMarker', fmt(L)], ['HiddenLoopStart', 0], ['HiddenLoopEnd', fmt(L)]].forEach(function (kv) { setv(clip, 'Loop/' + kv[0], kv[1]); });
          setv(clip, 'Name', p.pad_del_patron + ' ' + p.bpm.toFixed(1) + ' BPM');
          setv(clip, 'Color', sub(tr, 'Color').getAttribute('Value'));
          setv(clip, 'TimeSignature/TimeSignatures/RemoteableTimeSignature/Numerator', p.flag === 1 ? 3 : 4);
          totalNotes += buildNotes(doc, clip, sel, toKey, p.esperado);
        } else {
          slot = clone(slotEmpty);
          slot.setAttribute('Id', String(si));
        }
        sl.appendChild(slot);
      });
      while (kids(sl).length < nsc) { var s2 = clone(slotEmpty); s2.setAttribute('Id', String(kids(sl).length)); sl.appendChild(s2); }
      tracks.appendChild(tr);
    });

    var sc = sub(ls, 'Scenes');
    kids(sc).forEach(function (c) { sc.removeChild(c); });
    pat.forEach(function (p, si) {
      var s = clone(sceneTpl);
      s.setAttribute('Id', String(si));
      setv(s, 'Name', p.pad_del_patron + ' · ' + p.bpm.toFixed(1) + ' BPM' + (p.flag === 1 ? ' · 3/4' : ''));
      setv(s, 'Tempo', fmt(p.bpm)); setv(s, 'IsTempoEnabled', 'true');
      setv(s, 'TimeSignatureId', p.flag === 1 ? 200 : 201); setv(s, 'IsTimeSignatureEnabled', 'true');
      sc.appendChild(s);
    });
    while (kids(sc).length < nsc) {
      var s = clone(sceneTpl);
      s.setAttribute('Id', String(kids(sc).length));
      setv(s, 'Name', '(vacia)'); setv(s, 'IsTempoEnabled', 'false'); setv(s, 'IsTimeSignatureEnabled', 'false');
      sc.appendChild(s);
    }
    Array.prototype.slice.call(ls.getElementsByTagName('ClipSlotList')).forEach(function (l) {
      var k = kids(l);
      while (k.length > nsc) l.removeChild(k.pop());
      while (k.length < nsc) { var c = clone(k[k.length - 1]); c.setAttribute('Id', String(k.length)); l.appendChild(c); k.push(c); }
    });

    var bpm0 = pat[0].bpm, main = sub(ls, 'MainTrack');
    setv(main, 'DeviceChain/Mixer/Tempo/Manual', fmt(bpm0));
    kids(sub(main, 'AutomationEnvelopes/Envelopes'), 'AutomationEnvelope').forEach(function (env) {
      var pid = sub(env, 'EnvelopeTarget/PointeeId');
      if (pid && pid.getAttribute('Value') === '8') kids(sub(env, 'Automation/Events'), 'FloatEvent').forEach(function (fe) { fe.setAttribute('Value', fmt(bpm0)); });
    });
    setv(ls, 'Transport/CurrentTime', 0);
    Array.prototype.slice.call(ls.getElementsByTagName('LastPresetRef')).forEach(function (lp) {
      var v = sub(lp, 'Value');
      if (v) kids(v).forEach(function (c) { v.removeChild(c); });
    });
    setv(ls, 'NextPointeeId', renumber(kids(tracks), 30000));

    SH.step('Empaquetando el proyecto de Live');
    var xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(doc.documentElement) + '\n';
    var zip = new JSZip(), prj = name + ' Project/';
    zip.file(prj + name + '.als', await A.gzip(new TextEncoder().encode(xml)));
    Object.keys(wavs).forEach(function (n) { zip.file(prj + 'Samples/Imported/' + n, wavs[n]); });
    var buf = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 3 } });
    return { buffer: buf, name: name, notes: totalNotes, tracks: spec.length, scenes: nsc, chrom: chrom.map(padname) };
  };

  // ---------- todo junto: origen SP → proyecto abierto ----------
  Q.open = async function (src) {
    var dec = await Q.decode(src);
    var live = await Q.buildLive(dec);
    var P = await A.open(live.buffer, live.name + ' Project.zip');
    P.fromSp = { proyecto: dec.info.proyecto, bpms: dec.info.bpms.slice(0, 3), notas: live.notes };
    P.saveName = live.name + ' Project.zip';
    dec.info.warnings.forEach(function (w) { P.warnings.push(w); });
    return P;
  };
})();
