/* SP Live Head — motor de audio (Web Audio): muestras, disparo one-shot / gate / loop / reverse, cromático, tempo, swing */
(function () {
  'use strict';
  var SH = window.SH;
  var AU = SH.audio = {};
  var ctx = null, master = null;
  var LOOKAHEAD = 0.12, TICK = 25;
  var RELEASE = 0.02;

  function makeMaster(c, raw) {                 // mismo encadenado en tiempo real y en el render sin conexión
    var m = c.createGain(); m.gain.value = 0.8;
    var comp = c.createDynamicsCompressor();
    comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.12;
    if (raw) { m.gain.value = 1; m.connect(c.destination); return m; }
    m.connect(comp); comp.connect(c.destination);
    return m;
  }

  AU.ensure = function () {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC({ latencyHint: 'interactive' });
      master = makeMaster(ctx);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };
  AU.context = function () { return ctx; };

  // ---------- muestras ----------
  AU.preparePad = async function (P, pad) {
    if (pad.buf || pad.bufErr || !pad.sample) return;
    var c = AU.ensure();
    var f = SH.als.findSampleFile(P, pad.sample);
    if (!f) { pad.bufErr = 'No se encuentra el archivo de la muestra (' + pad.sample.rel + ')'; return; }
    try {
      var ab = await f.async('arraybuffer');
      var full = await c.decodeAudioData(ab);
      var ratio = full.sampleRate / (pad.sample.sr || full.sampleRate);
      var s = Math.max(0, Math.round(pad.sample.start * ratio));
      var e = Math.min(full.length, Math.round((pad.sample.end + 1) * ratio));
      if (!(e > s)) { s = 0; e = full.length; }
      var len = e - s, ch = full.numberOfChannels;
      var buf = c.createBuffer(ch, len, full.sampleRate), rev = c.createBuffer(ch, len, full.sampleRate);
      for (var i = 0; i < ch; i++) {
        var src = full.getChannelData(i).subarray(s, e);
        buf.getChannelData(i).set(src);
        var r = rev.getChannelData(i);
        for (var j = 0; j < len; j++) r[j] = src[len - 1 - j];
      }
      pad.buf = buf; pad.revBuf = rev;
    } catch (err) {
      pad.bufErr = 'No se pudo decodificar «' + pad.sample.rel + '»: ' + (err && err.message || err);
      console.warn(pad.bufErr);
    }
  };

  AU.prepareAll = async function (P, onProgress) {
    var list = P.pads.filter(function (p) { return p.sample; }), n = 0;
    for (var i = 0; i < list.length; i++) {
      await AU.preparePad(P, list[i]);
      n++;
      if (onProgress) onProgress(n, list.length);
    }
  };

  // ---------- una nota ----------
  // c: contexto (en tiempo real o sin conexión), voices: {padId: voz} para el corte al repetir el pad
  function playNote(c, dest, voices, pad, semis, when, durSec, vel, forceHold) {
    var buf = pad.reverse ? pad.revBuf : pad.buf;
    if (!buf) return null;
    var prev = voices[pad.id];
    if (prev) {
      try { prev.g.gain.cancelScheduledValues(when); prev.g.gain.setTargetAtTime(0, when, 0.004); prev.src.stop(when + 0.03); } catch (e) { /* ya parada */ }
    }
    var src = c.createBufferSource(), g = c.createGain();
    src.buffer = buf;
    src.playbackRate.value = Math.pow(2, semis / 12);
    var vg = SH.clamp(vel / 127, 0.02, 1);
    g.gain.setValueAtTime(vg, when);
    src.connect(g); g.connect(dest);
    var mode = pad.mode;
    if (mode === 'loop') { src.loop = true; src.loopStart = 0; src.loopEnd = buf.duration; }
    src.start(when);
    if (mode !== 'oneshot' && !forceHold && durSec != null) {
      var endT = when + Math.max(durSec, 0.005);
      g.gain.setValueAtTime(vg, endT);
      g.gain.linearRampToValueAtTime(0, endT + RELEASE);
      src.stop(endT + RELEASE + 0.005);
    }
    var v = { src: src, g: g };
    voices[pad.id] = v;
    src.onended = function () { if (voices[pad.id] === v) delete voices[pad.id]; try { g.disconnect(); } catch (e) { /* nada */ } };
    return v;
  }

  // ---------- swing (deformación del tiempo dentro de cada par de rejilla) ----------
  AU.swingTime = function (t, g, pct) {
    if (!(pct > 50.01) || !(g > 0)) return t;
    var s = pct / 100, pair = 2 * g;
    var base = Math.floor((t + 1e-9) / pair) * pair, pos = t - base;
    if (pos < g) return base + pos * 2 * s;
    return base + 2 * g * s + (pos - g) * 2 * (1 - s);
  };

  // nota de un patrón → {pad, semis} según la pista
  function resolve(P, T, n) {
    if (T.kind === 'chrom') {
      var pad = P.padById[T.padId];
      return pad ? { pad: pad, semis: n.k - 60 } : null;
    }
    var pi = SH.als.padIndexFromNote(n.k);
    if (pi < 0) return null;
    var pd = P.padById[SH.padLabel(T.bank || 'A', pi)];
    return pd ? { pad: pd, semis: 0 } : null;
  }
  AU.resolve = resolve;

  // ---------- reproducción en bucle de un patrón ----------
  var PL = AU.player = {
    playing: false, P: null, pat: null, bpm: 120, swing: 50, swingGrid: 0.25,
    anchorTime: 0, anchorBeat: 0, cursor: 0, timer: null, voices: {}, onStop: null
  };

  PL.start = function (P, pat) {
    var c = AU.ensure();
    PL.stop(true);
    PL.P = P; PL.pat = pat; PL.bpm = pat.bpm;
    PL.anchorTime = c.currentTime + 0.06; PL.anchorBeat = 0; PL.cursor = 0;
    PL.voices = {};
    PL.playing = true;
    PL.timer = setInterval(PL.tick, TICK);
    PL.tick();
  };
  PL.stop = function (silent) {
    if (PL.timer) clearInterval(PL.timer);
    PL.timer = null;
    var wasPlaying = PL.playing;
    PL.playing = false;
    var c = ctx;
    if (c) {
      Object.keys(PL.voices).forEach(function (k) {
        var v = PL.voices[k];
        try { v.g.gain.cancelScheduledValues(0); v.g.gain.setTargetAtTime(0, c.currentTime, 0.01); v.src.stop(c.currentTime + 0.06); } catch (e) { /* nada */ }
      });
    }
    PL.voices = {};
    if (wasPlaying && !silent && PL.onStop) PL.onStop();
  };
  PL.setBpm = function (b) {
    if (PL.playing) {
      var now = ctx.currentTime, nb = PL.anchorBeat + (now - PL.anchorTime) * PL.bpm / 60;
      PL.anchorTime = now; PL.anchorBeat = nb;
    }
    PL.bpm = b;
  };
  PL.beatToTime = function (ab) { return PL.anchorTime + (ab - PL.anchorBeat) * 60 / PL.bpm; };
  PL.position = function () {
    if (!PL.playing || !ctx) return 0;
    var ab = PL.anchorBeat + (ctx.currentTime - PL.anchorTime) * PL.bpm / 60;
    var L = PL.pat.beats;
    return ab < 0 ? 0 : ab % L;
  };
  PL.tick = function () {
    if (!PL.playing) return;
    var c = ctx, P = PL.P, pat = PL.pat, L = pat.beats;
    var nowBeat = PL.anchorBeat + (c.currentTime - PL.anchorTime) * PL.bpm / 60;
    var horizon = Math.max(nowBeat, 0) + LOOKAHEAD * PL.bpm / 60;
    var guard = 0;
    while (PL.cursor < horizon - 1e-9 && guard++ < 8) {
      var iter = Math.floor(PL.cursor / L + 1e-9), base = iter * L;
      var from = PL.cursor - base, to = Math.min(horizon, base + L) - base;
      P.tracks.forEach(function (T) {
        (pat.clips[T.idx] || []).forEach(function (n) {
          var tt = AU.swingTime(n.t, PL.swingGrid, PL.swing);
          if (tt < from - 1e-9 || tt >= to - 1e-9 || tt >= L) return;
          var r = resolve(P, T, n);
          if (!r) return;
          var when = PL.beatToTime(base + tt);
          if (when < c.currentTime) when = c.currentTime;
          playNote(c, master, PL.voices, r.pad, r.semis, when, n.d * 60 / PL.bpm, n.v, false);
        });
      });
      PL.cursor = base + to;
      if (to >= L - 1e-9) PL.cursor = base + L;
    }
  };

  // ---------- previsualización de un pad (clic en el pad) ----------
  var prevVoices = {};
  AU.previewStart = function (pad, semis) {
    if (!pad.buf) return;
    var c = AU.ensure();
    var v = playNote(c, master, prevVoices, pad, semis || 0, c.currentTime + 0.005, null, 112, true);
    return v;
  };
  AU.previewStop = function (pad) {
    var v = prevVoices[pad.id];
    if (!v || !ctx) return;
    if (pad.mode === 'oneshot') return;     // el one-shot suena entero
    try { v.g.gain.cancelScheduledValues(ctx.currentTime); v.g.gain.setTargetAtTime(0, ctx.currentTime, RELEASE / 3); v.src.stop(ctx.currentTime + RELEASE * 2); } catch (e) { /* nada */ }
  };
  AU.previewNote = function (P, T, n) {
    var r = resolve(P, T, n);
    if (!r || !r.pad.buf) return;
    var c = AU.ensure();
    var dur = r.pad.mode === 'oneshot' ? null : Math.min(Math.max(n.d * 60 / (PL.bpm || 120), 0.05), 0.6);
    playNote(c, master, prevVoices, r.pad, r.semis, c.currentTime + 0.005, dur, n.v, dur == null);
  };

  // ---------- render sin conexión (pruebas / futura exportación a WAV) ----------
  AU.renderPattern = async function (P, pat, loops, tail, raw) {
    var sr = 44100, L = pat.beats, spb = 60 / pat.bpm;
    var dur = L * spb * (loops || 1) + (tail == null ? 1 : tail);
    var off = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
    var voices = {}, dest = makeMaster(off, raw);
    for (var it = 0; it < (loops || 1); it++) {
      P.tracks.forEach(function (T) {
        (pat.clips[T.idx] || []).slice().sort(function (a, b) { return a.t - b.t; }).forEach(function (n) {
          var r = resolve(P, T, n);
          if (!r) return;
          var tt = AU.swingTime(n.t, PL.swingGrid, PL.swing);
          playNote(off, dest, voices, r.pad, r.semis, (it * L + tt) * spb, n.d * spb, n.v, false);
        });
      });
    }
    return await off.startRendering();
  };

  // WAV de 16 bits (para «Exportar WAV»)
  AU.encodeWav = function (ab) {
    var ch = ab.numberOfChannels, len = ab.length, sr = ab.sampleRate;
    var out = new DataView(new ArrayBuffer(44 + len * ch * 2));
    function s(o, t) { for (var i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); }
    s(0, 'RIFF'); out.setUint32(4, 36 + len * ch * 2, true); s(8, 'WAVE'); s(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, sr, true);
    out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); s(36, 'data'); out.setUint32(40, len * ch * 2, true);
    var o = 44, data = [];
    for (var c = 0; c < ch; c++) data.push(ab.getChannelData(c));
    for (var i = 0; i < len; i++) for (var k = 0; k < ch; k++) { var v = SH.clamp(data[k][i], -1, 1); out.setInt16(o, v < 0 ? v * 32768 : v * 32767, true); o += 2; }
    return new Blob([out.buffer], { type: 'audio/wav' });
  };
})();
