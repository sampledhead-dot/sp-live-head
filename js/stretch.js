/* SP Live Head / MPC-Head · stretch.js (común) — STRETCH del pad (como el «Stretch» de Koala y el Warp de la MPC y de Melodee).
 *
 * pad.stretch = { beats: N }: la parte que suena del pad (inicio–fin) dura N negras al tempo del patrón, sin cambiar el tono.
 *  - En la app: se estira al tocar (WSOLA, el mismo método que el «Ajustar al tempo» de CrazyHead), con caché por tempo.
 *  - A Ableton: Simpler con Warp (marcadores) y la muestra original: Live la ajusta solo al tempo.
 *  - A la SP-404MK2 y a la MPC Sample: la muestra se «consolida» (se guarda ya estirada al tempo de sus patrones). */
(function () {
  'use strict';
  var ST = SPL.stretch = {};

  /* WSOLA: ratio = duración nueva / duración original. chs = canales (Float32Array). */
  ST.wsola = function (chs, ratio, sr) {
    var n = chs[0].length, N = Math.max(1, Math.round(n * ratio));
    var win = Math.max(64, Math.round(sr * 0.046) & ~1), hop = win >> 1, tol = Math.round(sr * 0.012);
    var mono = new Float32Array(n + 2 * win);
    for (var c = 0; c < chs.length; c++) for (var i = 0; i < n; i++) mono[i] += chs[c][i] / chs.length;
    var w = new Float32Array(win); for (i = 0; i < win; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / win);
    var out = chs.map(function () { return new Float32Array(N + win); }), prev = 0;
    for (var k = 0; ; k++) {
      var o = k * hop; if (o >= N) break;
      var ideal = Math.round(o / ratio), best = ideal;
      if (k > 0) {
        var tgt = prev + hop, bc = -1e30;
        for (var cand = Math.max(0, ideal - tol), e = Math.min(n - win, ideal + tol); cand <= e; cand += 2) {
          var s = 0; for (var j = 0; j < win; j += 4) s += mono[tgt + j] * mono[cand + j];
          if (s > bc) { bc = s; best = cand; }
        }
      }
      best = Math.max(0, Math.min(Math.max(0, n - win), best));
      for (c = 0; c < chs.length; c++) {
        var src = chs[c], dst = out[c];
        for (j = 0; j < win; j++) { var x = best + j < n ? src[best + j] : 0; dst[o + j] += x * ((k === 0 && j < hop) ? 1 : w[j]); }
      }
      prev = best;
    }
    return out.map(function (a) { return a.subarray(0, N); });
  };

  ST.on = function (pad) { return !!(pad && pad.stretch && Number(pad.stretch.beats) > 0); };
  // segundos que dura la parte que suena estirada a ese tempo
  ST.seconds = function (pad, bpm) { return Number(pad.stretch.beats) * 60 / (bpm || 120); };
  // tempo propio de la muestra: con N negras en la parte inicio–fin
  ST.sampleBpm = function (pad) {
    var sec = ((pad.end || pad.frames) - (pad.start || 0)) / (pad.sr || 44100);
    return sec > 0 ? Number(pad.stretch.beats) * 60 / sec : 0;
  };
  // propuesta de negras para una muestra a un tempo (la potencia de 2 más cercana, o la negra más cercana si es corta)
  ST.guessBeats = function (pad, bpm) {
    var sec = ((pad.end || pad.frames) - (pad.start || 0)) / (pad.sr || 44100), b = sec * (bpm || 120) / 60;
    if (b <= 0) return 4;
    var p2 = Math.pow(2, Math.round(Math.log2(b)));
    return Math.abs(p2 - b) / b < 0.2 ? p2 : Math.max(1, Math.round(b));
  };

  function region(chs, s, e) { return chs.map(function (a) { return a.subarray(s, e); }); }
  function channelsOf(buf) { var o = []; for (var c = 0; c < buf.numberOfChannels; c++) o.push(buf.getChannelData(c)); return o; }

  /* Para tocar: el pad con su parte ya estirada a ese tempo (caché en el pad). Necesita pad.buf (decodificado). */
  ST.voicePad = function (pad, bpm) {
    if (!ST.on(pad) || !pad.buf) return null;
    var F = pad.buf.length, s = Math.max(0, Math.min(F - 1, pad.start | 0)), e = Math.max(s + 1, Math.min(F, pad.end || F));
    var sr = pad.buf.sampleRate, want = Math.max(16, Math.round(ST.seconds(pad, bpm) * sr));
    var key = [s, e, F, want].join(':');
    if (pad._stKey !== key || !pad._stBuf) {
      var t0 = performance.now();
      var outCh = ST.wsola(region(channelsOf(pad.buf), s, e), want / (e - s), sr);
      var b = new AudioBuffer({ length: want, numberOfChannels: outCh.length, sampleRate: sr });
      var r = new AudioBuffer({ length: want, numberOfChannels: outCh.length, sampleRate: sr });
      outCh.forEach(function (ch, c) {
        b.copyToChannel(ch, c);
        var rv = new Float32Array(want); for (var i = 0; i < want; i++) rv[i] = ch[want - 1 - i]; r.copyToChannel(rv, c);
      });
      pad._stKey = key; pad._stBuf = b; pad._stRev = r;
      SPL.step('STRETCH ' + pad.id + ': ' + (e - s) + ' → ' + want + ' fotogramas (' + Math.round(performance.now() - t0) + ' ms)');
    }
    var k = want / (e - s), lt = Math.max(0, Math.min(want - 1, Math.round(((pad.loopTop | 0) - s) * k)));
    var v = Object.assign({}, pad, { buf: pad._stBuf, revBuf: pad._stRev, start: 0, end: want, loopTop: lt, ppBuf: null, ppKey: null, frames: want });
    return v;
  };
  ST.forget = function (pad) { if (pad) { pad._stKey = null; pad._stBuf = null; pad._stRev = null; } };

  /* Tempo al que se consolida un pad: el de los patrones que lo tocan (el más usado); si ninguno, el del proyecto. */
  ST.padBpm = function (P, pad) {
    var M = SPL.model, count = {}, note = M.padNote(pad.index);
    (P.patterns || []).forEach(function (q) {
      var n = (q.clips[pad.bank] || []).filter(function (x) { return x.k === note; }).length + (q.clips[pad.id] || []).length;
      if (n) count[q.bpm] = (count[q.bpm] || 0) + n;
    });
    var ks = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; });
    var proj = P.tempo && P.tempo.project, first = P.patterns && P.patterns[0] && P.patterns[0].bpm;
    return { bpm: ks.length ? Number(ks[0]) : (proj || first || 120), mixed: ks.length > 1 };
  };

  /* Copia del proyecto con los pads con STRETCH ya estirados (para la SP y la MPC, que no estiran). P no cambia. */
  ST.consolidate = async function (P, warn) {
    var M = SPL.model, list = (P.pads || []).filter(ST.on);
    if (!list.length) return P;
    var pads = [], byId = {}, done = [];
    for (var i = 0; i < P.pads.length; i++) {
      var p = P.pads[i];
      if (!ST.on(p) || !p.data) { pads.push(p); byId[p.id] = p; continue; }
      var t = ST.padBpm(P, p), full = p.buf || await M.decode(p.data, p.sr);
      var F = full.length, s = Math.max(0, Math.min(F - 1, p.start | 0)), e = Math.max(s + 1, Math.min(F, p.end || F)), sr = full.sampleRate;
      var want = Math.max(16, Math.round(ST.seconds(p, t.bpm) * sr));
      var outCh = ST.wsola(region(channelsOf(full), s, e), want / (e - s), sr);
      var q = Object.assign({}, p);
      M.setPadAudio(q, { channels: outCh, sampleRate: sr, numberOfChannels: outCh.length }, p.name);
      q.loopTop = Math.max(0, Math.min(want - 1, Math.round(((p.loopTop | 0) - s) * want / (e - s))));
      q.stretch = null; q.pitch = p.pitch; q.fine = p.fine;
      pads.push(q); byId[q.id] = q;
      done.push(p.id + ' (' + Math.round(t.bpm * 100) / 100 + ' BPM)');
      if (t.mixed && warn) warn.push(p.id + ': lo tocan patrones con tempos distintos; se ha estirado al más usado (' + t.bpm + ' BPM).');
      await new Promise(function (r) { setTimeout(r, 0); });
    }
    if (warn && done.length) warn.push('STRETCH consolidado (la muestra va ya estirada al tempo): ' + done.join(', ') + '.');
    return Object.assign({}, P, { pads: pads, padById: byId });
  };
})();
