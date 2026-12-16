/* SP Live Head — Ableton Live 12 ⇄ modelo de la app.
 *  exportZip(P): genera el proyecto de Live (zip con «<nombre> Project/<nombre>.als» + Samples/Imported/*.wav) a partir de la
 *  plantilla embebida (template.js), con la misma lógica que el conversor sp404_to_als.py y los ajustes de pad de la v2:
 *  inicio/fin, punto de bucle, nivel, panorama, tono, grupo de silencio (choke), ONE SHOT/GATE/LOOP y REVERSE.
 *  importZip(buffer): abre un zip de Live con esa estructura (als.js) y lo pasa al modelo.
 *  Regla: Live 12.4 se cierra con un set de una sola escena → siempre ≥ 2 escenas (relleno «(vacia)»).
 */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model, A = SPL.als;
  var L = SPL.live = {};
  var kids = A.kids, sub = A.sub, setv = A.setVal, fmt = A.fmt, val = A.val;
  var COLORS = [10, 9, 6, 14, 25, 3];
  // Paleta de colores de Live (índice 0–69, la de los clips, pistas y cadenas): el color de un pad va al más parecido
  var PALETTE = ['FF94A6', 'FFA529', 'CC9927', 'F7F47C', 'BFFB00', '1AFF2F', '25FFA8', '5CFFE8', '8BC5FF', '5480E4', '92A7FF', 'D86CE4', 'E553A0', 'FFFFFF',
    'FF3636', 'F66C03', '99724B', 'FFF034', '87FF67', '3DC300', '00BFAF', '19E9FF', '10A4EE', '007DC0', '886CE4', 'B677C6', 'FF39D4', 'D0D0D0',
    'E2675A', 'FFA374', 'D3AD71', 'EDFFAE', 'D2E498', 'BAD074', '9BC48D', 'D4FDE1', 'CDF1F8', 'B9C1E3', 'CDBBE4', 'AE98E5', 'E5DCE1', 'A9A9A9',
    'C6928B', 'B78256', '99836A', 'BFBA69', 'A6BE00', '7DB04D', '88C2BA', '9BB3C4', '85A5C2', '8393CC', 'A595B5', 'BF9FBE', 'BC7196', '7B7B7B',
    'AF3333', 'A95131', '724F41', 'DBC300', '85961F', '539F31', '0A9C8E', '236384', '1A2F96', '2F52A2', '624BAD', 'A34BAD', 'CC2E6E', '3C3C3C'].map(function (h) { return parseInt(h, 16); });
  L.PALETTE = PALETTE;
  L.liveColor = function (rgb) {
    var r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255, best = 0, bd = Infinity;
    PALETTE.forEach(function (c, i) {
      var dr = r - ((c >> 16) & 255), dg = g - ((c >> 8) & 255), db = b - (c & 255), rm = (r + ((c >> 16) & 255)) / 2;
      var d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;      // distancia «redmean»
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  function hasColor(p) { return p && p.color != null && p.color >= 0; }

  function desc(el, tag) { return el.getElementsByTagName(tag)[0] || null; }
  function setIn(el, tag, path, v) { var d = desc(el, tag); if (!d) throw new Error('Falta «' + tag + '» en la plantilla'); return setv(d, path, v); }
  function trySet(el, path, v) { var e = sub(el, path); if (e) e.setAttribute('Value', String(v)); return !!e; }
  function clone(e) { return e.cloneNode(true); }
  function ce(doc, tag, attrs) { var e = doc.createElement(tag); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  // nivel por defecto del pad (SP 127, MPC 100 = 0 dB) = volumen por defecto de Simpler (−12 dB)
  L.levelToDb = function (lv) { var d = M.levelDb(lv); return !isFinite(d) ? -36 : clamp(-12 + d, -36, 36); };
  L.dbToLevel = function (db) { return db <= -35.9 ? 0 : M.dbLevel(db + 12); };

  function setSample(owner, pad) {
    var part = desc(owner, 'MultiSamplePart');
    var fr = sub(part, 'SampleRef/FileRef');
    setv(fr, 'RelativePathType', 1);
    setv(fr, 'RelativePath', 'Samples/Imported/' + pad.wav);
    setv(fr, 'Path', 'Samples/Imported/' + pad.wav);
    setv(fr, 'OriginalFileSize', pad.data.length);
    setv(fr, 'OriginalCrc', 0);
    var sr = sub(part, 'SampleRef');
    setv(sr, 'LastModDate', Math.floor(Date.now() / 1000));
    setv(sr, 'DefaultDuration', pad.frames);
    setv(sr, 'DefaultSampleRate', pad.sr);
    var s = clamp(pad.start | 0, 0, pad.frames - 1), e = clamp(pad.end | 0, s + 1, pad.frames), lt = clamp(pad.loopTop | 0, s, e - 1);
    var hold = pad.hold == null ? 100 : clamp(pad.hold, 1, 100);          // HOLD de la SP: solo suena esa parte (desde donde empieza a sonar)
    if (!pad.loop && hold < 100) { var keep = Math.max(1, Math.round((e - s) * hold / 100)); if (pad.reverse && !pad.pingpong) s = e - keep; else e = s + keep; lt = clamp(lt, s, e - 1); }
    setv(part, 'SampleStart', s);
    setv(part, 'SampleEnd', e - 1);
    setv(part, 'SustainLoop/Start', pad.loop ? lt : s); setv(part, 'SustainLoop/End', e - 1);
    setv(part, 'ReleaseLoop/Start', s); setv(part, 'ReleaseLoop/End', e - 1);
    // STRETCH → Warp de Simpler/Sampler: dos marcadores con el tempo propio de la muestra; Live la ajusta solo al tempo del set
    var wp = sub(part, 'SampleWarpProperties');
    if (wp && SPL.stretch && SPL.stretch.on(pad)) {
      var s0 = clamp(pad.start | 0, 0, pad.frames - 1), e0 = clamp(pad.end || pad.frames, s0 + 1, pad.frames);
      var spb = (e0 - s0) / pad.sr / Number(pad.stretch.beats), dur = pad.frames / pad.sr, wm = sub(wp, 'WarpMarkers'), doc = part.ownerDocument;
      setv(wp, 'IsWarped', 'true'); setv(wp, 'WarpMode', 4);                           // 4 = Complex (sirve para loops con melodía)
      if (wm) {
        kids(wm).forEach(function (c) { wm.removeChild(c); });
        wm.appendChild(ce(doc, 'WarpMarker', { Id: '0', SecTime: '0', BeatTime: '0' }));
        wm.appendChild(ce(doc, 'WarpMarker', { Id: '1', SecTime: fmt(dur), BeatTime: fmt(dur / spb) }));
      }
    }
    return part;
  }
  /* ENVELOPE de la SP → Live: ATTACK/RELEASE (127 = 3 s) son los fundidos de One-Shot (ms); en Classic (LOOP), Attack/Release del envolvente */
  function setEnv(dev, pad) {
    var a = M.envSec(pad.attack) * 1000, r = M.envSec(pad.release) * 1000;
    if (!a && !r) return;
    if (!pad.loop) { if (a) trySet(dev, 'VolumeAndPan/OneShotEnvelope/FadeInTime/Manual', fmt(a)); if (r) trySet(dev, 'VolumeAndPan/OneShotEnvelope/FadeOutTime/Manual', fmt(r)); }
    else { if (a) trySet(dev, 'VolumeAndPan/Envelope/AttackTime/Manual', fmt(Math.max(0.1, a))); if (r) trySet(dev, 'VolumeAndPan/Envelope/ReleaseTime/Manual', fmt(Math.max(0.1, r))); }
  }
  // nivel, panorama y tono (mismas rutas en Simpler y en Sampler)
  function setTone(dev, pad) {
    trySet(dev, 'VolumeAndPan/Volume/Manual', fmt(L.levelToDb(pad.level == null ? M.LEVEL_DEF : pad.level)));
    trySet(dev, 'VolumeAndPan/Panorama/Manual', fmt(clamp((pad.pan || 0) / 50, -1, 1)));
    trySet(dev, 'Pitch/TransposeKey/Manual', clamp(pad.pitch | 0, -48, 48));
    trySet(dev, 'Pitch/TransposeFine/Manual', fmt(clamp(pad.fine || 0, -50, 50)));
  }

  function buildNotes(doc, clip, notes) {
    var per = {};
    notes.forEach(function (n) { (per[n.k] = per[n.k] || []).push([n.t, Math.max(n.d, 0.01), clamp(Math.round(n.v), 1, 127)]); });
    var nt = sub(clip, 'Notes'), kts = sub(nt, 'KeyTracks');
    kids(kts).forEach(function (c) { kts.removeChild(c); });
    var nid = 1, total = 0;
    Object.keys(per).map(Number).sort(function (a, b) { return a - b; }).forEach(function (key, ki) {
      var evs = per[key].sort(function (a, b) { return a[0] - b[0]; });
      var kt = ce(doc, 'KeyTrack', { Id: ki }), ne = ce(doc, 'Notes', {});
      kt.appendChild(ne); kts.appendChild(kt);
      evs.forEach(function (e) { ne.appendChild(ce(doc, 'MidiNoteEvent', { Time: fmt(e[0]), Duration: fmt(e[1]), Velocity: String(e[2]), OffVelocity: '64', NoteId: nid })); nid++; total++; });
      kt.appendChild(ce(doc, 'MidiKey', { Value: key }));
    });
    var g = sub(nt, 'NoteIdGenerator'); if (g && g.hasAttribute('Value')) g.setAttribute('Value', String(nid));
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
  function tsId(num, den) { return 99 * Math.round(Math.log2(den)) + (num - 1); }
  // notas limpias para Live: sin duplicados ni solapes en la misma tecla, dentro del clip
  function clean(list, Lb) { return M.cleanNotes(list.filter(function (n) { return n.t >= 0 && n.t < Lb - 1e-9; }).map(function (n) { return { t: n.t, d: n.d, v: n.v, k: n.k }; }), Lb); }

  /* LOOP sin GATE (enganche de la SP): un toque empieza el bucle y el siguiente toque del mismo pad lo para.
     Live no tiene enganche: cada par de toques pasa a ser una nota larga (la última, si queda abierta, hasta el final del clip). */
  function latchToNotes(P, T, list, Lb) {
    var byPad = {}, out = [];
    list.forEach(function (n) {
      var pad = T.kind === 'chrom' ? P.padById[T.padId] : P.padById[M.padLabel(T.bank, M.padIndexFromNote(n.k))];
      if (pad && pad.loop && !pad.gate) (byPad[pad.id] = byPad[pad.id] || []).push(n); else out.push(n);
    });
    Object.keys(byPad).forEach(function (id) {
      var a = byPad[id].slice().sort(function (x, y) { return x.t - y.t; });
      for (var i = 0; i < a.length; i += 2) {
        var on = a[i], off = a[i + 1];
        out.push({ t: on.t, d: Math.max(0.01, (off ? off.t : Lb) - on.t), v: on.v, k: on.k });
      }
    });
    return out;
  }
  L.latchToNotes = latchToNotes;

  /* Notas de una pista de Live (M.liveTracks) en un patrón: las de cada pad, con su enganche resuelto y
     pasadas a la nota del pad en el Drum Rack del canal (o tal cual, en la pista cromática) */
  L.trackNotes = function (P, T, pat) {
    if (T.kind === 'chrom') { var c = T.pads[0]; return latchToNotes(P, { kind: 'chrom', padId: c.id }, pat.clips[c.id] || [], pat.beats); }
    var out = [];
    T.pads.forEach(function (p) {
      var k = M.padNote(p.index), to = T.noteOf(p);
      var mine = (pat.clips[p.bank] || []).filter(function (n) { return n.k === k; });
      latchToNotes(P, { kind: 'drum', bank: p.bank }, mine, pat.beats).forEach(function (n) { out.push({ t: n.t, d: n.d, v: n.v, k: to }); });
    });
    if (T.bank && T.orphans !== false) (pat.clips[T.bank] || []).forEach(function (n) {     // «Banco X»: también las notas de pads sin muestra, tal cual
      var i = M.padIndexFromNote(n.k), q = i >= 0 && P.padById[M.padLabel(T.bank, i)];
      if (!(q && M.hasSound(q))) out.push({ t: n.t, d: n.d, v: n.v, k: n.k });
    });
    return out;
  };

  /* Patrón → archivo MIDI (SMF tipo 1, 480 ppq), como «Export Pattern as SMF» de la app de Roland: una pista por pista de Ableton
     (mismas notas que en el .als: Drum Rack del banco o del canal, y la cromática con 60 = tono original), con su tempo y compás. */
  L.patternToMidi = function (P, pat) {
    var PPQ = 480, tracks = M.liveTracks(P), out = [], bytes = [];
    function vlq(n) { var b = [n & 0x7F]; n >>= 7; while (n > 0) { b.unshift((n & 0x7F) | 0x80); n >>= 7; } return b; }
    function str(t) { return Array.from(new TextEncoder().encode(t)); }
    function chunk(id, data) { var l = data.length; return str(id).concat([l >>> 24 & 255, l >>> 16 & 255, l >>> 8 & 255, l & 255], data); }
    function track(name, events) {          // events: [{t (ticks), b: bytes}]
      events.sort(function (a, b) { return a.t - b.t || (a.off === b.off ? 0 : a.off ? -1 : 1); });
      var d = [0, 0xFF, 0x03].concat(vlq(str(name).length), str(name)), last = 0;
      events.forEach(function (e) { d = d.concat(vlq(Math.max(0, e.t - last)), e.b); last = e.t; });
      var end = Math.round(pat.beats * PPQ); d = d.concat(vlq(Math.max(0, end - last)), [0xFF, 0x2F, 0x00]);
      return chunk('MTrk', d);
    }
    var us = Math.round(60000000 / (pat.bpm || 120)), den = Math.round(Math.log2(pat.tsDen || 4));
    var tempo = [{ t: 0, b: [0xFF, 0x51, 0x03, us >>> 16 & 255, us >>> 8 & 255, us & 255] }, { t: 0, b: [0xFF, 0x58, 0x04, pat.tsNum || 4, den, 24, 8] }];
    out.push(track(pat.id + ' ' + SPL.fmtBpm(pat.bpm) + ' BPM', tempo));
    var count = 0, nc = 0;
    tracks.forEach(function (T) {
      var ch = 9, ev = [];                  // baterías en el canal 10; cada pista cromática en su canal (1–9, 11–16)
      if (T.kind !== 'drum') { ch = nc < 9 ? nc : Math.min(15, nc + 1); nc++; }
      L.trackNotes(P, T, pat).forEach(function (n) {
        var t0 = Math.round(n.t * PPQ), t1 = Math.max(t0 + 1, Math.round((n.t + n.d) * PPQ)), k = SPL.clamp(n.k | 0, 0, 127), v = SPL.clamp(n.v | 0, 1, 127);
        ev.push({ t: t0, b: [0x90 | ch, k, v] }); ev.push({ t: t1, off: true, b: [0x80 | ch, k, 0] }); count++;
      });
      if (ev.length) out.push(track(T.name, ev));
    });
    var head = chunk('MThd', [0, 1, 0, out.length, PPQ >> 8, PPQ & 255]);
    out.forEach(function (c) { head = head.concat(c); });
    return { bytes: new Uint8Array(head), notes: count, tracks: out.length - 1 };
  };

  /* Buses de efectos de la SP (BUS 1 y BUS 2) en Live: dos pistas de retorno «BUS 1» y «BUS 2» (estructura sacada del set
     «Demo spbapp con buses fx» del usuario, Live 12.4, sin sus efectos). Como en la SP el bus es una inserción (el pad suena solo
     a través de los efectos del bus), cada pista de un bus manda a su retorno a 0 dB ANTES del fader y tiene el fader en −∞:
     con los retornos vacíos suena igual que sin buses; subir el fader añade la señal seca. Las pistas DRY no mandan nada.
     Tipo A (en serie, BUS 1 → BUS 2): el retorno BUS 1 manda a BUS 2 (antes del fader) y su fader va a −∞. Tipo B: en paralelo.
     El tipo y los efectos de los buses no se guardan en el proyecto de la SP (PROJECT_09_fx del usuario): se eligen al exportar. */
  var VOL_MIN = '0.0003162277571';
  function parseB64Xml(doc, b64) {
    var raw = Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); });
    return A.gunzip(raw).then(function (u) {
      var d = new DOMParser().parseFromString(new TextDecoder('utf-8').decode(u), 'application/xml');
      if (d.getElementsByTagName('parsererror').length) throw new Error('Plantilla de buses de Live no válida.');
      return doc.importNode(d.documentElement, true);
    });
  }
  var sendTpl = null, returnTpl = null;
  async function busTemplates(doc) {
    sendTpl = await parseB64Xml(doc, window.SPL_SEND_B64);
    returnTpl = await parseB64Xml(doc, window.SPL_RETURN_B64);
  }
  function fillSends(doc, tr, amounts, enabled) {
    var mx = sub(tr, 'DeviceChain/Mixer'), old = sub(mx, 'Sends'), sends = doc.createElement('Sends');
    amounts.forEach(function (a, i) {
      var h = sendTpl.cloneNode(true); h.setAttribute('Id', String(i));
      setv(h, 'Send/Manual', a > 0 ? '1' : VOL_MIN);
      setv(h, 'EnabledByUser', enabled[i] ? 'true' : 'false');
      sends.appendChild(h);
    });
    mx.replaceChild(sends, old);
  }
  function busSends(doc, tr, bus) {
    fillSends(doc, tr, [bus === 1 ? 1 : 0, bus === 2 ? 1 : 0], [true, true]);
    if (bus) setv(tr, 'DeviceChain/Mixer/Volume/Manual', VOL_MIN);
  }
  function addReturns(doc, ls, tracks, n, type) {
    ['BUS 1', 'BUS 2'].forEach(function (nm, i) {
      var r = returnTpl.cloneNode(true);
      r.setAttribute('Id', String(20 + n + i));
      setv(r, 'Name/EffectiveName', nm); setv(r, 'Name/UserName', nm); setv(r, 'Color', i ? 16 : 24);
      var serial = type === 'A' && i === 0;
      fillSends(doc, r, [0, serial ? 1 : 0], [false, serial]);
      setv(r, 'DeviceChain/Mixer/Volume/Manual', serial ? VOL_MIN : '1');
      tracks.appendChild(r);
    });
    var sp = sub(ls, 'SendsPre'), np = doc.createElement('SendsPre');
    [0, 1].forEach(function (i) { np.appendChild(ce(doc, 'SendPreBool', { Id: String(i), Value: 'true' })); });
    ls.replaceChild(np, sp);
  }

  /* Modelo → zip de Live. Devuelve { blob, name, notes, scenes, fillers, tracks } */
  /* ---------- BassHead (instrumento VST3 de Sampled Head) en una pista MIDI ----------
   * El identificador del VST3 sale de los códigos del plugin (JUCE: ABCDEF01 9182FAEB + «Smhd» + «Bshd»; ver
   * SH-apps/src/basshead/vst/CMakeLists.txt) y el estado es el texto de BassHead, el mismo que guarda Melodee.
   * El envoltorio del dispositivo (LomId…SourceContext) se copia de uno de la plantilla de Live 12. */
  L.BASSHEAD_UID = [-1412567295, -1853687061, 1399679076, 1114859620];
  function hexOf(text) {
    var b = new TextEncoder().encode(text), h = '';
    for (var i = 0; i < b.length; i++) h += (b[i] < 16 ? '0' : '') + b[i].toString(16).toUpperCase();
    return h.replace(/(.{80})/g, '$1\n').replace(/\n$/, '');
  }
  L.pluginDevice = function (doc, headerFrom, name, uid, state) {
    var dev = ce(doc, 'PluginDevice', { Id: '0' }), stop = false;
    kids(headerFrom).forEach(function (c) {
      if (stop || c.tagName === 'BreakoutIsExpanded') return;
      dev.appendChild(clone(c)); if (c.tagName === 'SourceContext') stop = true;
    });
    trySet(dev, 'UserName', ''); trySet(dev, 'Annotation', '');
    var sc = sub(dev, 'SourceContext'); if (sc) kids(sc).forEach(function (c) { sc.removeChild(c); }), sc.appendChild(ce(doc, 'Value', {}));
    var lp = sub(dev, 'LastPresetRef'); if (lp) kids(lp).forEach(function (c) { lp.removeChild(c); }), lp.appendChild(ce(doc, 'Value', {}));
    function add(parent, tag, v) { var e = ce(doc, tag, v === undefined ? {} : { Value: String(v) }); parent.appendChild(e); return e; }
    function uidEl(parent) { var u = add(parent, 'Uid'); uid.forEach(function (f, i) { add(u, 'Fields.' + i, f); }); }
    function mpe(parent) { var m = add(parent, 'MpeSettings'); add(m, 'ZoneType', 0); add(m, 'FirstNoteChannel', 1); add(m, 'LastNoteChannel', 15); }
    var info = ce(doc, 'Vst3PluginInfo', { Id: '0' });
    add(info, 'WinPosX', 47); add(info, 'WinPosY', 72); add(info, 'NumAudioInputs', 0); add(info, 'NumAudioOutputs', 1); add(info, 'IsPlaceholderDevice', 'false');
    var pre = ce(doc, 'Vst3Preset', { Id: '1' });
    add(pre, 'OverwriteProtectionNumber', 3076); add(pre, 'MpeEnabled', 0); mpe(pre); add(pre, 'ParameterSettings', '');
    add(pre, 'IsOn', 'true'); add(pre, 'PowerMacroControlIndex', -1);
    var rg = add(pre, 'PowerMacroMappingRange'); add(rg, 'Min', 64); add(rg, 'Max', 127);
    add(pre, 'IsFolded', 'false'); add(pre, 'StoredAllParameters', 'true');
    add(pre, 'DeviceLomId', 0); add(pre, 'DeviceViewLomId', 0); add(pre, 'IsOnLomId', 0); add(pre, 'ParametersListWrapperLomId', 0);
    uidEl(pre); add(pre, 'DeviceType', 1);
    var ps = add(pre, 'ProcessorState'); ps.textContent = hexOf(state || '');
    add(pre, 'ControllerState'); add(pre, 'Name', ''); add(pre, 'PresetRef');
    add(info, 'Preset').appendChild(pre);
    add(info, 'Name', name); uidEl(info); add(info, 'DeviceType', 1);
    add(dev, 'PluginDesc').appendChild(info);
    add(dev, 'MpeEnabled', 'false'); mpe(dev); add(dev, 'ParameterList');
    return dev;
  };

  L.exportZip = async function (P, opts) {
    opts = opts || {};
    var name = opts.name || M.cleanName(P.name || SPL.app);
    SPL.step('Preparando la plantilla de Live');
    var tplRaw = Uint8Array.from(atob(window.SPL_TEMPLATE_B64), function (c) { return c.charCodeAt(0); });
    var doc = new DOMParser().parseFromString(new TextDecoder('utf-8').decode(await A.gunzip(tplRaw)), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('La plantilla interna de Live no es un XML válido.');
    var ls = doc.getElementsByTagName('LiveSet')[0], tracks = sub(ls, 'Tracks'), tk = kids(tracks);
    var tDrum = clone(tk[2]), tSamp = clone(tk[1]), brTpl = clone(desc(tDrum, 'DrumBranch'));
    var slotsTpl = kids(sub(tDrum, 'DeviceChain/MainSequencer/ClipSlotList'), 'ClipSlot');
    var slotEmpty = clone(slotsTpl[5]), slotClip = clone(slotsTpl[0]), sceneTpl = clone(kids(sub(ls, 'Scenes'))[0]);
    kids(tracks).forEach(function (c) { tracks.removeChild(c); });
    if (opts.buses) await busTemplates(doc);

    M.tracks(P);
    var pads = P.pads.filter(M.hasSound), pat = P.patterns.slice().sort(function (a, b) { return M.cmpId(a.id, b.id); });
    if (!pat.length) throw new Error('El proyecto no tiene patrones.');
    var nsc = Math.max(pat.length, 2), spec = [], used = {};
    pads.forEach(function (p) { var nm = p.wav || (p.id + '.wav'); if (used[nm]) nm = p.id + '_' + Object.keys(used).length + '.wav'; used[nm] = p; p.wav = nm; });

    // pistas de Live: por canal (pad.group) o, sin canal, por banco; los cromáticos, una pista Sampler cada uno
    var BUS = !!opts.buses, LT = M.liveTracks(P, { buses: BUS });
    LT.forEach(function (T, ti) {
      var color = COLORS[ti % COLORS.length], tr, nm;
      // una pista cuyos pads tienen todos el mismo color toma ese color (y sus clips también)
      if (T.pads.length && T.pads.every(function (p) { return hasColor(p) && p.color === T.pads[0].color; })) color = L.liveColor(T.pads[0].color);
      if (T.kind === 'drum') {
        tr = clone(tDrum);
        var dev = desc(tr, 'DrumGroupDevice'), brs = sub(dev, 'Branches');
        kids(brs).forEach(function (c) { brs.removeChild(c); });
        T.pads.forEach(function (p, k) {
          var br = clone(brTpl);
          br.setAttribute('Id', String(k));
          var bn = p.id + ' ' + String(p.name || '').replace(/"/g, '').trim().slice(0, 24);
          setv(br, 'Name/EffectiveName', bn); setv(br, 'Name/UserName', bn);
          setv(br, 'BranchInfo/ReceivingNote', 128 - T.noteOf(p));
          trySet(br, 'BranchInfo/ChokeGroup', clamp(p.mute | 0, 0, 16));
          setSample(br, p);
          var sim = desc(br, 'OriginalSimpler');
          setTone(sim, p);
          if (p.reverse) setv(sim, 'Player/Reverse/Manual', 'true');
          // ONE SHOT = One-Shot · GATE = One-Shot que corta al soltar · LOOP (con o sin GATE) = Classic con bucle
          if (p.gate && !p.loop) setv(sim, 'VolumeAndPan/OneShotEnvelope/SustainMode/Manual', '1');
          if (p.loop) {
            setv(sim, 'Globals/PlaybackMode', '0');
            setv(sim, 'Player/LoopModulators/LoopOn/Manual', 'true');
            setv(sim, 'VolumeAndPan/Envelope/ReleaseTime/Manual', '50.0000038');
          }
          setEnv(sim, p);
          setv(br, 'Color', hasColor(p) ? L.liveColor(p.color) : color);   // color del pad (Melodee, MPC o la app) → color de la cadena
          if (hasColor(p)) trySet(br, 'Name/Annotation', 'Color ' + M.colorHex(p.color));   // el color exacto, para volver a la app
          brs.appendChild(br);
        });
        nm = T.name;
      } else {
        var p = T.pads[0];
        if (hasColor(p)) color = L.liveColor(p.color);
        tr = clone(tSamp);
        if (hasColor(p)) trySet(tr, 'Name/Annotation', 'Color ' + M.colorHex(p.color));
        var ms = desc(tr, 'MultiSampler');
        var part = setSample(ms, p);
        setv(part, 'Name', p.wav.replace(/\.wav$/i, ''));
        setv(part, 'RootKey', 60);
        setTone(ms, p);
        if (p.reverse) setv(ms, 'Player/Reverse/Manual', 'true');
        if (p.loop) setv(ms, 'Player/LoopModulators/LoopOn/Manual', 'true');
        setEnv(ms, p);
        nm = T.name;
      }
      setv(tr, 'Name/EffectiveName', nm); setv(tr, 'Name/UserName', nm); setv(tr, 'Color', color);
      if (BUS) busSends(doc, tr, T.bus | 0);
      spec.push({ T: T, tr: tr });
    });
    // pistas de BassHead (de Melodee): pista MIDI con el VST3 BassHead y sus ajustes; sin él (opts.noPlugins), solo las notas
    var simplerHdr = desc(brTpl, 'OriginalSimpler');
    (P.plugins || []).forEach(function (PL, k) {
      var tr = clone(tDrum), dev = desc(tr, 'DrumGroupDevice'), devs = dev.parentNode;
      devs.removeChild(dev);
      if (!opts.noPlugins) devs.appendChild(L.pluginDevice(doc, simplerHdr, 'BassHead', L.BASSHEAD_UID, PL.state));
      var nm = PL.name && PL.name !== 'BassHead' ? 'BassHead · ' + PL.name : 'BassHead';
      setv(tr, 'Name/EffectiveName', nm); setv(tr, 'Name/UserName', nm); setv(tr, 'Color', [69, 4, 24, 17][k % 4]);
      if (BUS) busSends(doc, tr, 0);
      spec.push({ T: { kind: 'plugin', t: PL.t, name: nm, pads: [] }, tr: tr });
    });

    var totalNotes = 0;
    spec.forEach(function (S, ti) {
      var tr = S.tr, T = S.T;
      tr.setAttribute('Id', String(20 + ti));
      var sl = sub(tr, 'DeviceChain/MainSequencer/ClipSlotList');
      kids(sl).forEach(function (c) { sl.removeChild(c); });
      pat.forEach(function (p, si) {
        var Lb = p.beats, notes = clean(T.kind === 'plugin' ? ((p.plug && p.plug[T.t]) || []) : L.trackNotes(P, T, p), Lb);
        if (T.kind === 'chrom') {
          var pd = T.pads[0];
          if (!pd.gate && !pd.loop) {            // ONE SHOT cromático: cada nota dura lo que la muestra a su tono (como en la SP)
            var sec = SPL.stretch && SPL.stretch.on(pd) ? SPL.stretch.seconds(pd, p.bpm) : (pd.end - pd.start) / pd.sr;
            notes = notes.map(function (n) { var d = sec * p.bpm / 60 / Math.pow(2, (n.k - 60 + pd.pitch + pd.fine / 100) / 12); return { t: n.t, d: Math.max(0.01, Math.min(d, Lb - n.t)), v: n.v, k: n.k }; });
          }
        }
        var slot;
        if (notes.length) {
          slot = clone(slotClip); slot.setAttribute('Id', String(si));
          var clip = sub(slot, 'ClipSlot/Value/MidiClip'); clip.setAttribute('Id', '0');
          setv(clip, 'CurrentStart', 0); setv(clip, 'CurrentEnd', fmt(Lb));
          [['LoopStart', 0], ['LoopEnd', fmt(Lb)], ['OutMarker', fmt(Lb)], ['HiddenLoopStart', 0], ['HiddenLoopEnd', fmt(Lb)]].forEach(function (kv) { setv(clip, 'Loop/' + kv[0], kv[1]); });
          setv(clip, 'Name', p.id + ' ' + p.bpm.toFixed(1) + ' BPM');
          setv(clip, 'Color', sub(tr, 'Color').getAttribute('Value'));
          setv(clip, 'TimeSignature/TimeSignatures/RemoteableTimeSignature/Numerator', p.tsNum);
          trySet(clip, 'TimeSignature/TimeSignatures/RemoteableTimeSignature/Denominator', p.tsDen);
          totalNotes += buildNotes(doc, clip, notes);
        } else { slot = clone(slotEmpty); slot.setAttribute('Id', String(si)); }
        sl.appendChild(slot);
      });
      while (kids(sl).length < nsc) { var s2 = clone(slotEmpty); s2.setAttribute('Id', String(kids(sl).length)); sl.appendChild(s2); }
      tracks.appendChild(tr);
    });

    if (BUS) addReturns(doc, ls, tracks, spec.length, opts.busType === 'B' ? 'B' : 'A');
    var sc = sub(ls, 'Scenes');
    kids(sc).forEach(function (c) { sc.removeChild(c); });
    pat.forEach(function (p, si) {
      var s = clone(sceneTpl); s.setAttribute('Id', String(si));
      var odd = !(p.tsNum === 4 && p.tsDen === 4);
      setv(s, 'Name', p.id + ' · ' + p.bpm.toFixed(1) + ' BPM' + (odd ? ' · ' + p.tsNum + '/' + p.tsDen : ''));
      setv(s, 'Tempo', fmt(p.bpm)); setv(s, 'IsTempoEnabled', 'true');
      setv(s, 'TimeSignatureId', tsId(p.tsNum, p.tsDen)); setv(s, 'IsTimeSignatureEnabled', 'true');
      sc.appendChild(s);
    });
    var fillers = 0;
    while (kids(sc).length < nsc) {
      var s = clone(sceneTpl); s.setAttribute('Id', String(kids(sc).length));
      setv(s, 'Name', '(vacia)'); setv(s, 'IsTempoEnabled', 'false'); setv(s, 'IsTimeSignatureEnabled', 'false');
      sc.appendChild(s); fillers++;
    }
    Array.prototype.slice.call(ls.getElementsByTagName('ClipSlotList')).forEach(function (l) {
      var k = kids(l);
      if (!k.length) return;          // pistas de retorno: lista vacía en Live (set del usuario)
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
    Array.prototype.slice.call(ls.getElementsByTagName('LastPresetRef')).forEach(function (lp) { var v = sub(lp, 'Value'); if (v) kids(v).forEach(function (c) { v.removeChild(c); }); });
    setv(ls, 'NextPointeeId', renumber(kids(tracks), 30000));

    SPL.step('Empaquetando el proyecto de Live');
    var xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(doc.documentElement) + '\n';
    var zip = new JSZip(), prj = name + ' Project/';
    zip.file(prj + name + '.als', await A.gzip(new TextEncoder().encode(xml)));
    pads.forEach(function (p) { zip.file(prj + 'Samples/Imported/' + p.wav, p.data); });
    var blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 }, mimeType: 'application/zip' });
    return { blob: blob, name: name, notes: totalNotes, scenes: nsc, fillers: fillers, tracks: spec.length, returns: BUS ? 2 : 0 };
  };

  /* zip de Live (con la estructura del conversor) → modelo */
  L.importZip = async function (buf, fileName) {
    var O = await A.open(buf, fileName);
    var P = { v: 2, name: (fileName || 'Proyecto').replace(/\.zip$/i, '').replace(/-editado$/i, '').replace(/ Project$/i, ''), origin: 'Ableton Live',
      pads: [], padById: {}, patterns: [], tracks: [], warnings: O.warnings.slice() };
    for (var i = 0; i < O.pads.length; i++) {
      var op = O.pads[i];
      if (!op.sample) continue;
      var f = A.findSampleFile(O, op.sample);
      if (!f) { P.warnings.push('No se encuentra la muestra de ' + op.id + ' (' + op.sample.rel + ').'); continue; }
      var raw = await f.async('uint8array'), info = M.parseWav(raw), pad = M.newPad(P, op.id);
      pad.name = op.name || op.id;
      if (info && info.format === 1 && info.bits === 16 && info.ch <= 2) { pad.data = raw; pad.sr = info.sr; pad.ch = info.ch; pad.frames = info.frames; }
      else {
        try { var ab = await M.decode(raw); M.setPadAudio(pad, ab, pad.name); } catch (e) { P.warnings.push('Muestra de ' + op.id + ' no decodificada: ' + e.message); M.removePad(P, op.id); continue; }
      }
      var ratio = (op.sample.sr && pad.sr) ? pad.sr / op.sample.sr : 1;
      pad.start = clamp(Math.round(op.sample.start * ratio), 0, pad.frames - 1);
      pad.end = clamp(Math.round((op.sample.end + 1) * ratio), pad.start + 1, pad.frames);
      pad.loopTop = pad.start;
      pad.gate = !!op.gate; pad.loop = !!op.loop; pad.reverse = op.reverse; pad.chromatic = !!op.chromatic;
      if (op.group) pad.group = op.group;
      if (op.bus === 0 || op.bus === 1 || op.bus === 2) pad.bus = op.bus;
      var dev = op.simpler || op.chromNode;
      if (dev) {
        var vol = Number(val(dev, 'VolumeAndPan/Volume/Manual')); if (isFinite(vol)) pad.level = L.dbToLevel(vol);
        var pan = Number(val(dev, 'VolumeAndPan/Panorama/Manual')); if (isFinite(pan)) pad.pan = Math.round(clamp(pan, -1, 1) * 50);
        var tk = Number(val(dev, 'Pitch/TransposeKey/Manual')); if (isFinite(tk)) pad.pitch = clamp(Math.round(tk), -24, 24);
        // fundidos de One-Shot (ms) → ATTACK / RELEASE de la SP (127 = 3 s); en bucle, el envolvente Attack/Release
        var toSp = function (ms) { return clamp(Math.round(ms / (M.ENV_SEC * 1000) * 127), 0, 127); };
        var fi = Number(val(dev, pad.loop ? 'VolumeAndPan/Envelope/AttackTime/Manual' : 'VolumeAndPan/OneShotEnvelope/FadeInTime/Manual'));
        var fo = Number(val(dev, pad.loop ? 'VolumeAndPan/Envelope/ReleaseTime/Manual' : 'VolumeAndPan/OneShotEnvelope/FadeOutTime/Manual'));
        if (isFinite(fi) && fi >= 2) pad.attack = toSp(fi);
        if (!pad.loop && isFinite(fo) && fo >= 2) pad.release = toSp(fo);
        var tf = Number(val(dev, 'Pitch/TransposeFine/Manual')); if (isFinite(tf)) pad.fine = clamp(Math.round(tf), -100, 100);
        var part = desc(dev, 'MultiSamplePart'), ls2 = part && Number(val(part, 'SustainLoop/Start'));
        if (pad.loop && isFinite(ls2)) pad.loopTop = clamp(Math.round(ls2 * ratio), pad.start, pad.end - 1);
        // Warp de Live → STRETCH: negras que dura la parte inicio–fin según los marcadores
        var wpI = part && sub(part, 'SampleWarpProperties');
        if (wpI && String(val(wpI, 'IsWarped')) === 'true') {
          var mk = Array.prototype.slice.call((sub(wpI, 'WarpMarkers') || { getElementsByTagName: function () { return []; } }).getElementsByTagName('WarpMarker'))
            .map(function (m) { return [Number(m.getAttribute('SecTime')), Number(m.getAttribute('BeatTime'))]; }).filter(function (m) { return isFinite(m[0]) && isFinite(m[1]); });
          var ref = sub(part, 'SampleRef'), srL = Number(val(ref, 'DefaultSampleRate')) || pad.sr || 44100;
          if (mk.length >= 2 && mk[mk.length - 1][1] > mk[0][1]) {
            var spbI = (mk[mk.length - 1][0] - mk[0][0]) / (mk[mk.length - 1][1] - mk[0][1]);
            var regS = ((Number(val(part, 'SampleEnd')) || 0) + 1 - (Number(val(part, 'SampleStart')) || 0)) / srL;
            if (spbI > 0 && regS > 0) pad.stretch = { beats: Math.round(regS / spbI * 100) / 100 };
          }
        }
      }
      if (op.branch) {
        var ch = Number(val(op.branch, 'BranchInfo/ChokeGroup')); if (ch > 0 && ch <= 10) pad.mute = ch;
        // color: el exacto de la nota de la cadena («Color #rrggbb») o el de la cadena si no es el de su pista ni uno de los que la app pone sola
        var an = /#([0-9a-f]{6})/i.exec(val(op.branch, 'Name/Annotation') || '');
        var bc = an ? -1 : Number(val(op.branch, 'Color')), tn = op.branch;
        if (an) pad.color = parseInt(an[1], 16);
        while (tn && !/Track$/.test(tn.nodeName)) tn = tn.parentNode;
        var tc = tn ? Number(val(tn, 'Color')) : NaN;
        if (bc >= 0 && bc < PALETTE.length && (bc !== tc || COLORS.indexOf(bc) < 0)) pad.color = PALETTE[bc];
      } else if (op.chromNode) {
        var tn2 = op.chromNode; while (tn2 && !/Track$/.test(tn2.nodeName)) tn2 = tn2.parentNode;
        var tc2 = tn2 ? Number(val(tn2, 'Color')) : NaN, an2 = tn2 && /#([0-9a-f]{6})/i.exec(val(tn2, 'Name/Annotation') || '');
        if (an2) pad.color = parseInt(an2[1], 16);
        else if (tc2 >= 0 && tc2 < PALETTE.length && COLORS.indexOf(tc2) < 0) pad.color = PALETTE[tc2];
      }
      pad.wav = op.id + '_' + M.cleanName(pad.name) + '.wav';
    }
    O.patterns.forEach(function (op) {
      var pat = { id: op.id, bpm: op.bpm, tsNum: op.tsNum, tsDen: op.tsDen, beats: op.beats, clips: {} };
      O.tracks.forEach(function (T) {
        var list = op.clips[T.idx] || [];
        if (T.kind === 'chrom') { if (list.length && T.padId) pat.clips[T.padId] = (pat.clips[T.padId] || []).concat(list.map(function (n) { return { t: n.t, d: n.d, v: n.v, k: n.k }; })); return; }
        list.forEach(function (n) {
          var id = T.noteMap && T.noteMap[n.k], pad = id && P.padById[id];
          if (pad) { pat.clips[pad.bank] = pat.clips[pad.bank] || []; pat.clips[pad.bank].push({ t: n.t, d: n.d, v: n.v, k: M.padNote(pad.index) }); }
          else if (!T.group && T.bank) { pat.clips[T.bank] = pat.clips[T.bank] || []; pat.clips[T.bank].push({ t: n.t, d: n.d, v: n.v, k: n.k }); }
        });
      });
      P.patterns.push(pat);
    });
    if (!P.patterns.length) M.newPattern(P, 'A01', null);
    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    M.ensureTempo(P);                              // cada banco, el tempo de su primer patrón (en la SP el tempo es del banco)
    P.groupOpts = {};
    O.tracks.forEach(function (T) { if (T.group && T.split) P.groupOpts[T.group] = { split: true }; });
    M.tracks(P);
    return P;
  };
})();
