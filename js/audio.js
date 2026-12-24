/* SP Live Head — motor de audio (Web Audio): muestras, disparo one-shot / gate / loop / reverse, cromático, tempo, swing */
(function () {
  'use strict';
  var SPL = window.SPL;
  var AU = SPL.audio = {};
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
      ctx = window.SHAudio ? SHAudio.create({ live: true, latencyHint: 'interactive' }) : new AC({ latencyHint: 'interactive' });
      master = makeMaster(ctx);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };
  AU.context = function () { return ctx; };

  // ---------- muestras ----------
  AU.preparePad = async function (P, pad) {
    if (pad.buf || !pad.data) return;
    try {
      var full = await SPL.model.decode(pad.data, pad.sr);
      var ch = full.numberOfChannels, len = full.length;
      var rev = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: full.sampleRate });
      for (var i = 0; i < ch; i++) { var src = full.getChannelData(i), r = rev.getChannelData(i); for (var j = 0; j < len; j++) r[j] = src[len - 1 - j]; }
      pad.buf = full; pad.revBuf = rev; pad.ppBuf = null; pad.bufErr = null;
      if (pad.frames !== len) { pad.frames = len; pad.end = Math.min(pad.end || len, len); if (!(pad.end > pad.start)) { pad.start = 0; pad.end = len; } }
    } catch (err) {
      pad.bufErr = 'No se pudo decodificar la muestra de ' + pad.id + ': ' + (err && err.message || err);
      console.warn(pad.bufErr);
    }
  };
  AU.invalidate = function (pad) { pad.buf = null; pad.revBuf = null; pad.ppBuf = null; if (SPL.stretch) SPL.stretch.forget(pad); };
  AU.prepareAll = async function (P, onProgress) {
    var list = P.pads.filter(function (p) { return p.data && !p.buf; }), n = 0;
    for (var i = 0; i < list.length; i++) { await AU.preparePad(P, list[i]); n++; if (onProgress) onProgress(n, list.length); }
  };

  // ---------- una nota (con los ajustes del pad como en la SP: inicio/fin, bucle, nivel, panorama, tono, grupo de silencio) ----------
  function choke(voices, key, when) {
    var prev = voices[key];
    if (!prev) return;
    try { prev.g.gain.cancelScheduledValues(when); prev.g.gain.setTargetAtTime(0, when, 0.004); prev.src.stop(when + 0.03); } catch (e) { /* ya parada */ }
    delete voices[key];
  }
  /* Ping-pong de la SP (Play Mode 2 y 3): la parte S–E hacia delante y luego hacia atrás (o al revés); en bucle rebota */
  function ppBuffer(c, pad, s, e) {
    var key = s + ':' + e + ':' + (pad.reverse ? 1 : 0);
    if (pad.ppBuf && pad.ppKey === key && pad.ppBuf.sampleRate === pad.buf.sampleRate) return pad.ppBuf;
    var n = e - s, ch = pad.buf.numberOfChannels, out = new AudioBuffer({ length: Math.max(2, n * 2), numberOfChannels: ch, sampleRate: pad.buf.sampleRate });
    for (var k = 0; k < ch; k++) {
      var src = pad.buf.getChannelData(k), d = out.getChannelData(k);
      for (var i = 0; i < n; i++) { var f = src[s + i], b = src[e - 1 - i]; if (pad.reverse) { d[i] = b; d[n + i] = f; } else { d[i] = f; d[n + i] = b; } }
    }
    pad.ppBuf = out; pad.ppKey = key; return out;
  }
  // tempo al que se estiran los pads con STRETCH (el del patrón que suena; al renderizar, el del patrón)
  var ST_BPM = null;
  AU.stretchBpm = function () { return ST_BPM || (PL.playing ? PL.bpm : (SPL.state && SPL.state.pat && SPL.state.pat.bpm) || PL.bpm || 120); };
  function playNote(c, dest, voices, pad, semis, when, durSec, vel, forceHold) {
    if (SPL.stretch && SPL.stretch.on(pad)) { var sv = SPL.stretch.voicePad(pad, AU.stretchBpm()); if (sv) pad = sv; }
    var buf = pad.reverse ? pad.revBuf : pad.buf;
    if (!buf) return null;
    var prev = voices[pad.id];
    if (pad.loop && !pad.gate && prev && prev.latch && !prev.done) {   // LOOP sin GATE: el segundo toque para el bucle
      choke(voices, pad.id, when);
      return null;
    }
    choke(voices, pad.id, when);
    if (pad.mute) Object.keys(voices).forEach(function (k) { var v = voices[k]; if (v && v.mute === pad.mute && k !== pad.id) choke(voices, k, when); });
    var sr = buf.sampleRate, F = buf.length;
    var s = Math.max(0, Math.min(F - 1, pad.start | 0)), e = Math.max(s + 1, Math.min(F, pad.end || F)), lt = Math.max(s, Math.min(e - 1, pad.loopTop | 0));
    var off, len, ls, le;
    if (pad.pingpong && pad.buf) { buf = ppBuffer(c, pad, s, e); off = 0; len = buf.duration; ls = 0; le = buf.duration; }
    else if (pad.reverse) { off = (F - e) / sr; len = (e - s) / sr; ls = (F - e) / sr; le = (F - lt) / sr; }
    else { off = s / sr; len = (e - s) / sr; ls = lt / sr; le = e / sr; }
    // ENVELOPE de la SP: HOLD = parte que suena (%), ATTACK/RELEASE = fundidos de entrada/salida (127 = 3 s) dentro de esa parte
    var hold = pad.hold == null ? 100 : SPL.clamp(pad.hold, 1, 100), aS = SPL.model.envSec(pad.attack), rS = SPL.model.envSec(pad.release);
    if (!pad.loop && hold < 100) len = len * hold / 100;
    var src = c.createBufferSource(), g = c.createGain(), pan = c.createStereoPanner ? c.createStereoPanner() : null;
    src.buffer = buf;
    var rate = Math.pow(2, (semis + (pad.pitch || 0) + (pad.fine || 0) / 100) / 12);
    src.playbackRate.value = rate;
    var vg = SPL.clamp(vel / 127, 0.02, 1) * SPL.clamp(SPL.model.levelGain(pad.level), 0, 2);
    if (aS > 0) { g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(vg, when + aS); } else g.gain.setValueAtTime(vg, when);
    if (!pad.loop && rS > 0) {
      var playDur = len / rate, rsAt = when + playDur - rS;
      if (rsAt > when + aS) g.gain.setValueAtTime(vg, rsAt);
      g.gain.linearRampToValueAtTime(0, when + playDur);
    }
    src.connect(g);
    if (pan) { pan.pan.value = SPL.clamp((pad.pan || 0) / 50, -1, 1); g.connect(pan); pan.connect(dest); } else g.connect(dest);
    var latch = !!pad.loop && !pad.gate;
    if (pad.loop) { src.loop = true; src.loopStart = ls; src.loopEnd = le; src.start(when, off); }
    else src.start(when, off, len);
    if (pad.gate && !forceHold && durSec != null) {
      var endT = when + Math.max(durSec, 0.005), relT = rS > 0 ? rS : RELEASE;
      if (g.gain.cancelAndHoldAtTime) g.gain.cancelAndHoldAtTime(endT); else g.gain.setValueAtTime(vg, endT);
      g.gain.linearRampToValueAtTime(0, endT + relT);
      src.stop(endT + relT + 0.005);
    }
    var v = { src: src, g: g, mute: pad.mute || 0, t0: when, rate: rate, sr: sr, from: pad.reverse ? e : s, dir: pad.reverse ? -1 : 1, s: s, e: e, lt: lt, loop: !!pad.loop, rev: !!pad.reverse, pp: !!pad.pingpong, hold: hold, rel: rS, latch: latch, done: false };
    voices[pad.id] = v;
    src.onended = function () { v.done = true; if (voices[pad.id] === v) delete voices[pad.id]; try { g.disconnect(); if (pan) pan.disconnect(); } catch (e) { /* nada */ } };
    return v;
  }
  AU._playNote = playNote;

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
    var pi = SPL.model.padIndexFromNote(n.k);
    if (pi < 0) return null;
    var pd = P.padById[SPL.model.padLabel(T.bank || 'A', pi)];
    if (pd && pd.chromatic) return null;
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
    if (SPL.stretch) P.pads.forEach(function (p) { if (SPL.stretch.on(p)) SPL.stretch.voicePad(p, pat.bpm); });   // STRETCH listo antes de sonar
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
  /* Pulso que SE OÍA en el instante perf (performance.now()/timeStamp de un evento): descuenta el retraso de salida
     del audio (móvil, Bluetooth…) y lo que tardó la app en atender el toque. Para grabar en su sitio lo que se toca. */
  PL.recOffsetMs = 0;
  try { PL.recOffsetMs = Number(localStorage.getItem(SPL.MACHINE.key + '.recOffset')) || 0; } catch (e) { }
  PL.heardBeat = function (perf) {
    if (!PL.playing || !ctx) return 0;
    var now = performance.now(); if (!(perf > 0) || perf > now) perf = now;
    var ct, ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
    if (ts && ts.performanceTime > 0 && ts.contextTime > 0) ct = ts.contextTime + (perf - ts.performanceTime) / 1000;
    else ct = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - (now - perf) / 1000;
    ct -= (PL.recOffsetMs || 0) / 1000;
    var ab = PL.anchorBeat + (ct - PL.anchorTime) * PL.bpm / 60, L = PL.pat.beats;
    return ((ab % L) + L) % L;
  };
  PL.latencyMs = function () {                  // retraso de salida que ve la app (para mostrarlo)
    if (!ctx) return null; var ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
    if (ts && ts.performanceTime > 0) return Math.max(0, Math.round((ctx.currentTime - ts.contextTime) * 1000 + (performance.now() - ts.performanceTime)));
    return Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000);
  };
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
  AU.previewStart = function (pad, semis, vel) {
    if (!pad.buf) return;
    var c = AU.ensure();
    var v = playNote(c, master, prevVoices, pad, semis || 0, c.currentTime + 0.005, null, vel || 112, true);
    return v;
  };
  AU.previewStopAll = function () { Object.keys(prevVoices).forEach(function (k) { choke(prevVoices, k, ctx ? ctx.currentTime : 0); }); };
  AU.previewPos = function (pad) {             // posición (fotograma) de la previsualización que suena, para el cursor del editor
    var v = prevVoices[pad.id]; if (!v || !ctx || v.t0 == null) return -1;
    var el = (ctx.currentTime - v.t0) * v.rate * v.sr; if (el < 0) return v.from;
    var span = v.e - v.s;
    if (v.pp) { var x2 = el % (2 * span); if (!v.loop && el > 2 * span * v.hold / 100) return -1; var fwd = (x2 < span) !== v.rev; var k2 = x2 < span ? x2 : x2 - span; return fwd ? v.s + k2 : v.e - k2; }
    if (!v.loop && el > span * v.hold / 100) return -1;
    if (!v.loop) { return v.rev ? v.e - el : v.s + el; }
    if (el <= span) return v.rev ? v.e - el : v.s + el;
    var lp = Math.max(1, v.e - v.lt), x = (el - span) % lp;
    return v.rev ? v.e - x : v.lt + x;
  };
  AU.previewStop = function (pad, force) {
    var v = prevVoices[pad.id];
    if (!v || !ctx) return;
    if (!pad.gate && !force) return;     // ONE SHOT suena entero; LOOP sin GATE sigue hasta el siguiente toque
    var rt = v.rel > 0 ? v.rel : RELEASE;
    try { if (v.g.gain.cancelAndHoldAtTime) v.g.gain.cancelAndHoldAtTime(ctx.currentTime); else v.g.gain.cancelScheduledValues(ctx.currentTime); v.g.gain.setTargetAtTime(0, ctx.currentTime, rt / 3); v.src.stop(ctx.currentTime + rt * 2); } catch (e) { /* nada */ }
  };
  AU.previewNote = function (P, T, n) {
    var r = resolve(P, T, n);
    if (!r || !r.pad.buf) return;
    var c = AU.ensure();
    var dur = !r.pad.gate ? (r.pad.loop ? 0.6 : null) : Math.min(Math.max(n.d * 60 / (PL.bpm || 120), 0.05), 0.6);
    if (r.pad.loop && !r.pad.gate) { var c0 = AU.ensure(); var v0 = playNote(c0, master, prevVoices, Object.assign({}, r.pad, { gate: true }), r.semis, c0.currentTime + 0.005, dur, n.v, false); return; }
    playNote(c, master, prevVoices, r.pad, r.semis, c.currentTime + 0.005, dur, n.v, dur == null);
  };

  // ---------- render sin conexión (pruebas / futura exportación a WAV) ----------
  AU.renderPattern = async function (P, pat, loops, tail, raw) {
    var sr = 44100, L = pat.beats, spb = 60 / pat.bpm;
    var dur = L * spb * (loops || 1) + (tail == null ? 1 : tail);
    var off = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
    var voices = {}, dest = makeMaster(off, raw), keepBpm = ST_BPM;
    ST_BPM = pat.bpm;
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
    ST_BPM = keepBpm;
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
    for (var i = 0; i < len; i++) for (var k = 0; k < ch; k++) { var v = SPL.clamp(data[k][i], -1, 1); out.setInt16(o, v < 0 ? v * 32768 : v * 32767, true); o += 2; }
    return new Blob([out.buffer], { type: 'audio/wav' });
  };
})();
