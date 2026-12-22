/* SP Live Head / MPC-Head · padtools.js (común) — herramientas de pads (26.12.77, ideas sacadas de SP Architect):
 *  - BPM y tonalidad de cada muestra al cargarla (se ven en el pad; el BPM va al tempo del pad de la SP y al .xpj)
 *  - Trocear (Chop) en 2, 4, 8 o 16 partes: iguales, por nivel (en los silencios) o por golpes, y crear los pads de una vez
 *  - Fundidos de entrada y salida
 *  - Bounce: un patrón → audio en un pad
 *  - MULTIPAD: un sonido repartido por los 16 pads de un banco (tono, volumen o pan)
 *  - MAPA: todos los bancos a la vez (tocar, elegir y arrastrar entre bancos) y el espacio que ocupa el proyecto */
(function () {
  'use strict';
  var PT = SPL.padTools = {}, M = SPL.model;
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function mono(buf, s, e) {
    var n = e - s, out = new Float32Array(n), nc = buf.numberOfChannels;
    for (var c = 0; c < nc; c++) { var d = buf.getChannelData(c); for (var i = 0; i < n; i++) out[i] += d[s + i] / nc; }
    return out;
  }

  // ---------- FFT (radix 2, en su sitio) ----------
  function fft(re, im) {
    var n = re.length, i, j, k, l;
    for (i = 1, j = 0; i < n; i++) { var bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (l = 2; l <= n; l <<= 1) {
      var ang = -2 * Math.PI / l, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += l) {
        var cr = 1, ci = 0;
        for (k = 0; k < l / 2; k++) {
          var a = i + k, b = a + l / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          var nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }

  // ---------- BPM y tonalidad ----------
  var NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function corr(a, b) { var ma = 0, mb = 0, i; for (i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12; var n = 0, da = 0, db = 0; for (i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) * (a[i] - ma); db += (b[i] - mb) * (b[i] - mb); } return n / Math.sqrt(da * db || 1); }
  /* x: mono, sr. Tonalidad con perfiles de Krumhansl sobre un cromagrama (55 Hz–2 kHz). null si no es tonal. */
  PT.key = function (x, sr) {
    var N = 8192, hop = 4096, chroma = new Float64Array(12), frames = 0, maxN = Math.min(x.length, sr * 40);
    if (maxN < N) return null;
    var win = new Float32Array(N); for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    var k0 = Math.ceil(55 * N / sr), k1 = Math.floor(2000 * N / sr), pcOf = new Int8Array(k1 + 1);
    for (var k = k0; k <= k1; k++) pcOf[k] = ((Math.round(12 * Math.log2(k * sr / N / 440)) + 9) % 12 + 12) % 12;
    var re = new Float32Array(N), im = new Float32Array(N);
    for (var s = 0; s + N <= maxN; s += hop) {
      for (i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
      fft(re, im);
      for (k = k0; k <= k1; k++) chroma[pcOf[k]] += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      frames++;
    }
    if (!frames) return null;
    var best = -2, bk = null;
    for (var t = 0; t < 12; t++) {
      var rot = []; for (i = 0; i < 12; i++) rot.push(chroma[(i + t) % 12]);
      var cM = corr(rot, MAJ), cm = corr(rot, MIN);
      if (cM > best) { best = cM; bk = NOTES[t]; }
      if (cm > best) { best = cm; bk = NOTES[t] + 'm'; }
    }
    return best >= 0.55 ? { key: bk, conf: best } : null;
  };
  /* BPM: envolvente de golpes (cambio de energía) y su autocorrelación entre 60 y 180 BPM; si la muestra dura un número
     redondo de negras a ese tempo (1, 2, 4, 8, 16, 32), se ajusta al exacto (los loops). null si es corta o sin ritmo. */
  PT.bpm = function (x, sr) {
    var dur = x.length / sr; if (dur < 1.2) return null;
    var hop = Math.round(sr * 0.01), n = Math.floor(x.length / hop), env = new Float32Array(n), prev = 0;
    for (var i = 0; i < n; i++) { var e = 0, p = 0; for (var j = 0; j < hop; j++) { var v = x[i * hop + j], d = v - p; p = v; e += d * d; } e = Math.log(1e-6 + e); env[i] = Math.max(0, e - prev); prev = e; }
    var mean = 0; for (i = 0; i < n; i++) mean += env[i]; mean /= n; for (i = 0; i < n; i++) env[i] = Math.max(0, env[i] - mean);
    function S(bpm) {
      var lag = 60 / bpm / 0.01, l0 = Math.floor(lag), fr = lag - l0, s = 0;
      for (var i2 = 0; i2 + l0 + 1 < n; i2++) s += env[i2] * (env[i2 + l0] * (1 - fr) + env[i2 + l0 + 1] * fr);
      return s;
    }
    var best = 0, bl = 0;
    for (var bpm = 60; bpm <= 180; bpm += 0.5) {
      var sc = S(bpm) * Math.exp(-0.5 * Math.pow(Math.log2(bpm / 100) / 0.9, 2));       // preferencia suave por tempos normales
      if (sc > best) { best = sc; bl = bpm; }
    }
    if (!best) return null;
    var raw = S(bl);
    if (bl > 150 && S(bl / 2) >= 0.5 * raw) bl = bl / 2;                                  // mitad de un doble tiempo
    var out = bl, bestLoop = 0;
    [1, 2, 4, 8, 16, 32, 64].forEach(function (beats) {                                    // un loop dura un número redondo de negras
      var lb = beats * 60 / dur; if (lb < 60 || lb > 180) return;
      var s2 = S(lb); if (s2 >= 0.45 * raw && s2 > bestLoop && (Math.abs(lb - bl) / bl < 0.04 || Math.abs(lb - 2 * bl) / bl < 0.08 || Math.abs(lb - bl / 2) / bl < 0.02 || s2 >= 0.6 * raw)) { bestLoop = s2; out = lb; }
    });
    if (out > 150 && S(out / 2) >= 0.5 * S(out)) out /= 2;
    return Math.round(out * 100) / 100;
  };
  PT.analyze = async function (P, pad) {
    if (!pad || !M.hasSound(pad)) return null;
    if (!pad.buf) await SPL.audio.preparePad(P, pad);
    var b = pad.buf; if (!b) return null;
    var s = Math.max(0, pad.start | 0), e = Math.min(b.length, pad.end || b.length), x = mono(b, s, e);
    var r = { bpm: PT.bpm(x, b.sampleRate), key: null }, k = PT.key(x, b.sampleRate); if (k) r.key = k.key;
    pad.bpm = r.bpm || null; pad.key = r.key || null;
    SPL.step('Análisis ' + pad.id + ': ' + (r.bpm ? r.bpm + ' BPM' : 'sin BPM') + ' · ' + (r.key || 'sin tonalidad'));
    return r;
  };
  PT.label = function (pad) { return [pad.bpm ? (Math.round(pad.bpm * 10) / 10).toString().replace('.', ',') : null, pad.key].filter(Boolean).join(' · '); };

  // ---------- trocear ----------
  PT.slices = function (buf, s, e, parts, mode) {
    var len = e - s, out = [], cuts = [];
    if (mode === 'equal' || len < parts * 64) { for (var i = 1; i < parts; i++) cuts.push(s + Math.round(len * i / parts)); }
    else {
      var sr = buf.sampleRate, hop = Math.max(64, Math.round(sr * 0.005)), x = mono(buf, s, e), n = Math.floor(x.length / hop), env = new Float32Array(n), att = new Float32Array(n), pv = 0;
      for (i = 0; i < n; i++) { var q = 0, dq = 0; for (var j = 0; j < hop; j++) { var v = x[i * hop + j], d = v - pv; pv = v; q += v * v; dq += d * d; } env[i] = Math.sqrt(q / hop); att[i] = Math.log(1e-7 + dq); }
      var score = new Float32Array(n);
      if (mode === 'level') { var mx = 0; for (i = 0; i < n; i++) mx = Math.max(mx, env[i]); for (i = 0; i < n; i++) score[i] = 1 - env[i] / (mx || 1); }   // los más silenciosos
      else for (i = 1; i < n; i++) {                                                                                          // golpes: subida de energía y de agudos
        var pe = 0, pa = 0, m = 0; for (var q2 = Math.max(0, i - 8); q2 < i; q2++) { pe += env[q2] * env[q2]; pa += Math.exp(att[q2]); m++; }
        var e2 = Math.max(env[i], i + 1 < n ? env[i + 1] : 0), a2 = Math.max(att[i], i + 1 < n ? att[i + 1] : -99);
        score[i] = Math.max(0, Math.log(1e-7 + e2 * e2) - Math.log(1e-7 + pe / m)) + 0.5 * Math.max(0, a2 - Math.log(1e-7 + pa / m));
      }
      var gap = Math.max(1, Math.floor(n / parts / 2)), idx = [];
      for (i = gap; i < n - gap; i++) if (mode === 'level' || (score[i] > 0 && score[i] >= score[i - 1] && score[i] >= score[i + 1])) idx.push(i);
      idx.sort(function (a, b) { return score[b] - score[a]; });
      var pick = [];
      for (var t = 0; t < idx.length && pick.length < parts - 1; t++) { var c = idx[t]; if (pick.every(function (p) { return Math.abs(p - c) >= gap; })) pick.push(c); }
      pick.sort(function (a, b) { return a - b; });
      var pre = mode === 'level' ? 0 : Math.round(sr * 0.004);
      cuts = pick.map(function (p) { return Math.max(s + 1, s + p * hop - pre); });
    }
    var b = [s].concat(cuts, [e]);
    for (i = 0; i < b.length - 1; i++) if (b[i + 1] > b[i]) out.push([b[i], b[i + 1]]);
    return out;
  };
  function freePads(P, fromId, n) {
    var B = SPL.BANKS, b0 = Math.max(0, B.indexOf(fromId[0])), out = [];
    for (var k = b0 * 16; k < B.length * 16 && out.length < n; k++) { var id = SPL.padLabel(B[Math.floor(k / 16)], k % 16); if (!M.hasSound(P.padById[id])) out.push(id); }
    for (k = 0; k < b0 * 16 && out.length < n; k++) { id = SPL.padLabel(B[Math.floor(k / 16)], k % 16); if (!M.hasSound(P.padById[id])) out.push(id); }
    return out;
  }
  PT.freePads = freePads;
  function waveThumb(cv, buf, s, e, cuts, hi) {
    var w = cv.width = Math.min(640, Math.max(280, cv.clientWidth || 560)), h = cv.height = 90, c = cv.getContext('2d');
    c.fillStyle = '#16120e'; c.fillRect(0, 0, w, h);
    var x = mono(buf, s, e), n = x.length;
    c.fillStyle = '#e0864a';
    for (var px = 0; px < w; px++) { var a = Math.floor(px * n / w), b = Math.floor((px + 1) * n / w), m = 0; for (var i = a; i < b; i++) m = Math.max(m, Math.abs(x[i])); c.fillRect(px, h / 2 - m * h / 2, 1, Math.max(1, m * h)); }
    (cuts || []).forEach(function (r, i) {
      var x0 = (r[0] - s) / (e - s) * w, x1 = (r[1] - s) / (e - s) * w;
      if (hi === i) { c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(x0, 0, x1 - x0, h); }
      c.fillStyle = '#fff'; c.fillRect(Math.round(x0), 0, 1, h); c.font = '10px sans-serif'; c.fillText(String(i + 1), x0 + 3, 11);
    });
  }
  PT.chopDialog = function (U, P, pad, h) {
    if (!pad.buf) { SPL.audio.preparePad(P, pad).then(function () { PT.chopDialog(U, P, pad, h); }); return; }
    var buf = pad.buf, s = pad.start | 0, e = pad.end || buf.length, o = { parts: 4, mode: 'hits' }, cuts = [], hi = -1;
    var w = el('div');
    w.appendChild(el('p', 'note', 'Parte lo que suena de ' + pad.id + ' (de S a E) en trozos y pone cada uno en un pad, con los ajustes de ' + pad.id + '. La muestra no se copia: cada pad usa su trozo.'));
    function seg(label, opts, key) {
      var r = el('div', 'row'), b = el('div', 'seg'); r.appendChild(el('label', null, label));
      opts.forEach(function (op) { var x = el('button', 'small', op[1]); x.onclick = function () { o[key] = op[0]; upd(); }; x.dataset.v = op[0]; b.appendChild(x); });
      r.appendChild(b); w.appendChild(r); return b;
    }
    var sP = seg('Trozos', [[2, '2'], [4, '4'], [8, '8'], [16, '16']], 'parts');
    var sM = seg('Cómo', [['equal', 'Iguales'], ['level', 'Por nivel'], ['hits', 'Por golpes']], 'mode');
    var cv = el('canvas', 'chop-cv'); cv.style.width = '100%'; w.appendChild(cv);
    var keys = el('div', 'chop-keys'); w.appendChild(keys);
    var dest = el('select', 'chop-dest'), dr = el('div', 'row'); dr.appendChild(el('label', null, 'Pads')); dr.appendChild(dest); w.appendChild(dr);
    var nt = el('p', 'note'); w.appendChild(nt);
    function upd() {
      [sP, sM].forEach(function (b) { Array.prototype.forEach.call(b.children, function (x) { x.classList.toggle('on', String(o[b === sP ? 'parts' : 'mode']) === x.dataset.v); }); });
      cuts = PT.slices(buf, s, e, o.parts, o.mode); waveThumb(cv, buf, s, e, cuts, hi);
      keys.innerHTML = '';
      cuts.forEach(function (r, i) { var b = el('button', 'small', '▶ ' + (i + 1)); b.onpointerdown = function (ev) { ev.preventDefault(); hi = i; waveThumb(cv, buf, s, e, cuts, hi); SPL.audio.previewStart(Object.assign({}, pad, { id: pad.id + '#chop', start: r[0], end: r[1], loopTop: r[0], gate: false, loop: false }), 0, 110); }; keys.appendChild(b); });
      var free = freePads(P, pad.id, cuts.length), cur = dest.value;
      dest.innerHTML = '';
      var o1 = el('option', null, 'Pads libres: ' + (free.length ? free[0] + (free.length > 1 ? ' … ' + free[free.length - 1] : '') : 'no quedan') + (free.length < cuts.length ? ' (solo caben ' + free.length + ')' : '')); o1.value = 'free'; dest.appendChild(o1);
      SPL.BANKS.forEach(function (b) { for (var i = 0; i < 16; i++) { var id = SPL.padLabel(b, i), op = el('option', null, 'Desde ' + id + ' (sustituye lo que haya)'); op.value = id; dest.appendChild(op); } });
      if (cur) dest.value = cur;
      nt.textContent = cuts.length + ' trozos. Tócalos con los botones para oírlos.';
    }
    upd();
    U.modal('Trocear ' + pad.id, w, [{ label: 'Cancelar' }, { label: 'Crear los pads', cls: 'primary', id: 'chop-ok', onClick: function () {
      var ids;
      if (dest.value === 'free') ids = freePads(P, pad.id, cuts.length);
      else { var B = SPL.BANKS, k0 = B.indexOf(dest.value[0]) * 16 + Number(dest.value.slice(1)) - 1; ids = []; for (var k = k0; k < B.length * 16 && ids.length < cuts.length; k++) ids.push(SPL.padLabel(B[Math.floor(k / 16)], k % 16)); }
      if (!ids.length) { SPL.toast('No quedan pads libres', 'warn'); return false; }
      var made = PT.makeSlices(P, pad, cuts.slice(0, ids.length), ids);
      SPL.modified = true; if (h && h.done) h.done(made);
      SPL.toast(made.length + ' pads creados: ' + made[0] + (made.length > 1 ? ' … ' + made[made.length - 1] : ''), 'ok');
    } }], 'wide');
  };
  PT.makeSlices = function (P, pad, cuts, ids) {
    var made = [], base = String(pad.name || pad.id).slice(0, 19);
    cuts.forEach(function (r, i) {
      var id = ids[i]; if (!id) return;
      var np = id === pad.id ? pad : M.duplicatePad(P, pad.id, id); if (!np) return;
      np.start = r[0]; np.end = r[1]; np.loopTop = r[0]; np.name = base + ' ' + (i + 1); np.stretch = null; np.bpm = null;
      if (np !== pad) SPL.dev.liveDuplicate(P, pad.id, id); else SPL.dev.livePad(P, np, 'points');
      made.push(id);
    });
    M.tracks(P);
    return made;
  };

  // ---------- fundidos ----------
  PT.fade = function (pad, inMs, outMs, curve) {
    var b = pad.buf; if (!b) throw new Error('Muestra sin preparar');
    var s = pad.start | 0, e = pad.end || b.length, sr = b.sampleRate, fi = Math.min(e - s, Math.round(sr * inMs / 1000)), fo = Math.min(e - s, Math.round(sr * outMs / 1000));
    var chans = []; for (var c = 0; c < b.numberOfChannels; c++) chans.push(new Float32Array(b.getChannelData(c)));
    function g(t) { return curve === 'exp' ? t * t : t; }
    chans.forEach(function (d) { for (var i = 0; i < fi; i++) d[s + i] *= g(i / fi); for (i = 0; i < fo; i++) d[e - 1 - i] *= g(i / fo); });
    var keep = { start: pad.start, end: pad.end, loopTop: pad.loopTop, name: pad.name, wav: pad.wav };
    M.setPadAudio(pad, { channels: chans, sampleRate: sr, numberOfChannels: chans.length }, pad.name);
    pad.start = keep.start; pad.end = keep.end; pad.loopTop = keep.loopTop;
  };
  PT.fadeDialog = function (U, P, pad, h) {
    var w = el('div'), fi = el('input'), fo = el('input'), cu = el('select');
    fi.type = fo.type = 'number'; fi.min = fo.min = '0'; fi.max = fo.max = '10000'; fi.value = '10'; fo.value = '200'; fi.className = 'fade-in'; fo.className = 'fade-out';
    [['lin', 'Lineal'], ['exp', 'Suave (curva)']].forEach(function (x) { var op = el('option', null, x[1]); op.value = x[0]; cu.appendChild(op); });
    function r(l, n) { var d = el('div', 'row'); d.appendChild(el('label', null, l)); d.appendChild(n); w.appendChild(d); }
    r('Entrada (ms)', fi); r('Salida (ms)', fo); r('Curva', cu);
    w.appendChild(el('p', 'note', 'Se aplican a la parte que suena (de S a E) y cambian la muestra (se puede deshacer).'));
    U.modal('Fundidos de ' + pad.id, w, [{ label: 'Cancelar' }, { label: 'Aplicar', cls: 'primary', id: 'fade-ok', onClick: async function () {
      try { if (!pad.buf) await SPL.audio.preparePad(P, pad); SPL.sampleEd.pushUndo(pad); PT.fade(pad, Number(fi.value) || 0, Number(fo.value) || 0, cu.value); await SPL.audio.preparePad(P, pad); h.changed(pad, 'data', 'fade'); if (h.rerender) h.rerender(); SPL.toast('Fundidos aplicados en ' + pad.id, 'ok'); }
      catch (e) { SPL.fail(e, 'fundidos'); }
    } }]);
  };

  // ---------- bounce: patrón → pad ----------
  PT.bounceDialog = function (U, done) {
    var P = SPL.state.P, pat = SPL.state.pat; if (!P || !pat) return;
    var w = el('div'), ps = el('select', 'bn-pat'), lo = el('select', 'bn-loops'), tl = el('select', 'bn-tail'), ds = el('select', 'bn-dest');
    P.patterns.forEach(function (p) { var o = el('option', null, p.id + ' · ' + SPL.fmtBpm(p.bpm) + ' BPM'); o.value = p.id; ps.appendChild(o); }); ps.value = pat.id;
    [1, 2, 4].forEach(function (n) { var o = el('option', null, n + (n === 1 ? ' vez' : ' veces')); o.value = n; lo.appendChild(o); });
    [[0, 'Sin cola (cuadra como loop)'], [1, '1 s de cola'], [2, '2 s de cola']].forEach(function (x) { var o = el('option', null, x[1]); o.value = x[0]; tl.appendChild(o); });
    var free = freePads(P, SPL.state.padId || 'A01', 160);
    free.forEach(function (id) { var o = el('option', null, id + ' · vacío'); o.value = id; ds.appendChild(o); });
    function r(l, n) { var d = el('div', 'row'); d.appendChild(el('label', null, l)); d.appendChild(n); w.appendChild(d); }
    r('Patrón', ps); r('Repetir', lo); r('Final', tl); r('Al pad', ds);
    w.appendChild(el('p', 'note', 'Graba el patrón tal como suena en la app (con los ajustes de cada pad) y lo pone como muestra en un pad libre.'));
    if (!free.length) w.appendChild(el('p', 'note', 'No quedan pads libres.'));
    U.modal('Bounce: patrón → pad', w, [{ label: 'Cancelar' }, { label: 'Hacer el bounce', cls: 'primary', id: 'bn-ok', onClick: async function () {
      if (!ds.value) return;
      try {
        var p = P.patterns.filter(function (x) { return x.id === ps.value; })[0], loops = Number(lo.value), tail = Number(tl.value);
        SPL.step('Bounce ' + p.id + ' → ' + ds.value);
        var ab = await SPL.audio.renderPattern(P, p, loops, tail);
        var pad = P.padById[ds.value] || M.newPad(P, ds.value);
        M.setPadAudio(pad, ab, 'Bounce ' + p.id); pad.gate = false; pad.loop = false; pad.bpm = p.bpm; pad.key = null;
        await SPL.audio.preparePad(P, pad); SPL.dev.livePad(P, pad, 'data', 'load');
        SPL.modified = true; if (done) done(pad.id);
        SPL.toast('Bounce de ' + p.id + ' en ' + pad.id + ' (' + (pad.frames / pad.sr).toFixed(2).replace('.', ',') + ' s)', 'ok');
      } catch (e) { SPL.fail(e, 'bounce'); }
    } }]);
  };

  // ---------- MULTIPAD ----------
  var VELS = [1, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110, 127];
  PT.multipadDialog = function (U, P, pad, done) {
    var w = el('div'), md = el('select', 'mp-mode'), bk = el('select', 'mp-bank'), st = el('input'); st.type = 'checkbox'; st.className = 'mp-stretch';
    [['pitch', 'Tono: 16 semitonos (como CHROMATIC: de −8 a +7)'], ['level', 'Volumen: 16 niveles (como 16 VELOCITY)'], ['pan', 'Pan: de izquierda a derecha']].forEach(function (x) { var o = el('option', null, x[1]); o.value = x[0]; md.appendChild(o); });
    SPL.BANKS.forEach(function (b) { var used = 0; for (var i = 0; i < 16; i++) if (M.hasSound(P.padById[SPL.padLabel(b, i)])) used++; var o = el('option', null, 'Banco ' + b + (used ? ' (' + used + ' pads con muestra: se sustituyen)' : ' (vacío)')); o.value = b; if (!used && !bk.value) o.selected = true; bk.appendChild(o); });
    var free = SPL.BANKS.filter(function (b) { for (var i = 0; i < 16; i++) if (M.hasSound(P.padById[SPL.padLabel(b, i)])) return false; return true; });
    if (free.length) bk.value = free[0];
    function r(l, n) { var d = el('div', 'row'); d.appendChild(el('label', null, l)); d.appendChild(n); w.appendChild(d); }
    r('Repartir', md); r('En el', bk);
    if (SPL.stretch) { var l = el('label', 'chk'); l.appendChild(st); l.appendChild(document.createTextNode(' Con STRETCH (siguen el tempo sin cambiar el tono)')); w.appendChild(l); }
    w.appendChild(el('p', 'note', 'Copia ' + pad.id + ' en los 16 pads de un banco, cada uno con un tono, un volumen o un pan distinto (en el orden de la escala: de abajo a la izquierda hacia arriba).'));
    U.modal('MULTIPAD de ' + pad.id, w, [{ label: 'Cancelar' }, { label: 'Repartir', cls: 'primary', id: 'mp-ok', onClick: function () {
      var made = PT.multipad(P, pad, bk.value, md.value, st.checked); SPL.modified = true; if (done) done(made);
      SPL.toast('MULTIPAD: ' + pad.id + ' repartido en el banco ' + bk.value, 'ok');
    } }]);
  };
  PT.multipad = function (P, pad, bank, mode, withStretch) {
    var src = Object.assign({}, pad), made = [];
    var beats = withStretch && SPL.stretch ? (SPL.stretch.on(pad) ? pad.stretch.beats : SPL.stretch.guessBeats(pad, pad.bpm || (SPL.state.pat && SPL.state.pat.bpm) || 120)) : 0;
    for (var i = 0; i < 16; i++) {
      var id = SPL.padLabel(bank, i), pos = M.chromPos(i), np;
      if (id === pad.id) np = pad; else { np = M.duplicatePad(P, pad.id, id); if (!np) continue; }
      np.chromatic = false;
      if (mode === 'pitch') { np.pitch = SPL.clamp((src.pitch | 0) + pos - 8, -24, 24); np.name = String(src.name || src.id).slice(0, 18) + ' ' + (pos - 8 > 0 ? '+' : '') + (pos - 8); }
      else if (mode === 'level') { np.level = Math.max(1, Math.round((src.level || M.LEVEL_DEF) * VELS[pos] / 127)); np.name = String(src.name || src.id).slice(0, 18) + ' v' + VELS[pos]; }
      else { np.pan = Math.round(-50 + pos * 100 / 15); np.name = String(src.name || src.id).slice(0, 18) + ' p' + np.pan; }
      if (beats) np.stretch = { beats: beats };
      if (np !== pad) SPL.dev.liveDuplicate(P, pad.id, id); else SPL.dev.livePad(P, np, mode === 'pitch' ? 'pitch' : mode);
      made.push(id);
    }
    M.tracks(P);
    return made;
  };

  // ---------- espacio ----------
  PT.capacity = function (P) {
    var bytes = 0, secs = 0, n = 0, sp = SPL.MACHINE.id === 'sp';
    P.pads.filter(M.hasSound).forEach(function (p) { var sec = (p.frames || 0) / (p.sr || 48000); secs += sec; n++; bytes += sp ? Math.round(sec * 48000) * (p.ch || 2) * 2 + 512 : (p.data ? p.data.length : 0); });
    return { bytes: bytes, secs: secs, pads: n };
  };
  PT.capacityText = function (P) {
    var c = PT.capacity(P), mb = c.bytes / 1048576;
    return c.pads + ' pads con muestra · ' + (mb < 10 ? mb.toFixed(1) : Math.round(mb)).toString().replace('.', ',') + ' MB' + (SPL.MACHINE.id === 'sp' ? ' en la SP' : '') + ' · ' + Math.floor(c.secs / 60) + ' min ' + Math.round(c.secs % 60) + ' s de audio';
  };

  // ---------- MAPA ----------
  PT.mapDialog = function (U) {
    var P = SPL.state.P; if (!P) return;
    var w = el('div', 'map'), info = el('p', 'note map-info', PT.capacityText(P)); w.appendChild(info);
    if (SPL.dev && SPL.dev.freeSpace && SPL.dev.connected && SPL.dev.connected()) SPL.dev.freeSpace().then(function (t) { if (t) info.textContent += ' · libre en la SP: ' + t; }, function () { });
    var grid = el('div', 'map-grid'); w.appendChild(grid);
    w.appendChild(el('p', 'note', 'Toca un pad para oírlo y elegirlo. Arrástralo a otro (de cualquier banco) para moverlo o copiarlo.'));
    function render() {
      grid.innerHTML = '';
      SPL.BANKS.forEach(function (b) {
        var box = el('div', 'map-bank'), used = 0, g = el('div', 'map-pads');
        for (var q = 0; q < 16; q++) (function (i) {
          var id = SPL.padLabel(b, i), p = P.padById[id], has = M.hasSound(p), t = el('div', 'map-pad' + (has ? '' : ' empty') + (SPL.state.padId === id ? ' sel' : ''));
          t.dataset.id = id; if (has) { used++; t.textContent = (p.name || id).slice(0, 10); t.title = id + ' · ' + (p.name || '') + (PT.label(p) ? ' · ' + PT.label(p) : ''); if (p.color != null && p.color >= 0) t.style.setProperty('--pc', M.colorHex(p.color)), t.classList.add('colored'); }
          t.onpointerdown = function (e) {
            e.preventDefault(); if (!has) { SPL.ui.selectPad(id); render(); return; }
            SPL.audio.previewStart(p, 0, 110);
            var up = function () { window.removeEventListener('pointerup', up); SPL.audio.previewStop(p); if (!document.querySelector('.pad-ghost')) { SPL.ui.selectPad(id); render(); } };
            window.addEventListener('pointerup', up);
            U.padDrag(e, id);
          };
          g.appendChild(t);
        })(M.padAt(q));
        box.appendChild(el('b', null, b + (P.bankLabels && P.bankLabels[b] ? ' · ' + P.bankLabels[b] : '') + ' (' + used + ')'));
        box.appendChild(g); grid.appendChild(box);
      });
    }
    render();
    U.modal('Mapa: todos los bancos', w, [{ label: 'Cerrar' }], 'wide');
  };

  // ---------- en el editor del pad ----------
  PT.editorOps = function (op, P, pad, h, box) {
    op('🔪 Trocear…', 'Partir la muestra en 2, 4, 8 o 16 trozos y crear un pad con cada uno', function () { PT.chopDialog(SPL.ui, P, pad, { done: function () { h.refreshAll && h.refreshAll(); } }); });
    op('◢◣ Fundidos…', 'Fundido de entrada y de salida', function () { PT.fadeDialog(SPL.ui, P, pad, h); });
    op('▦ MULTIPAD…', 'Repartir este sonido por los 16 pads de un banco (tono, volumen o pan)', function () { PT.multipadDialog(SPL.ui, P, pad, function () { h.refreshAll && h.refreshAll(); }); });
    op('🎯 BPM y tono', 'Detectar el tempo y la tonalidad de la muestra', async function () {
      var r = await PT.analyze(P, pad); if (h.changed) h.changed(pad, 'bpm');
      SPL.toast(pad.id + ': ' + (r && r.bpm ? (r.bpm + ' BPM').replace('.', ',') : 'sin tempo claro') + ' · ' + (r && r.key ? r.key : 'sin tonalidad clara'), 'ok'); if (h.rerender) h.rerender();
    });
    // sacar el WAV arrastrando (ordenador) o con un toque
    var a = el('a', 'wav-out', '⇱ WAV'), nm = M.cleanName(pad.name || pad.id) + '.wav', url = null;
    a.title = 'Arrástralo al escritorio o a tu DAW para sacar la muestra (o tócalo para descargarla)';
    a.draggable = true; a.href = '#';
    function u() { if (!url && pad.data) url = URL.createObjectURL(new Blob([pad.data], { type: 'audio/wav' })); return url; }
    a.addEventListener('pointerenter', u);
    a.addEventListener('dragstart', function (e) { var x = u(); if (!x) return; e.dataTransfer.setData('DownloadURL', 'audio/wav:' + nm + ':' + new URL(x, location.href).href); e.dataTransfer.setData('text/uri-list', x); e.dataTransfer.effectAllowed = 'copy'; });
    a.onclick = function (e) { e.preventDefault(); if (pad.data) SPL.downloadBlob(new Blob([pad.data], { type: 'audio/wav' }), nm); };
    op.box.appendChild(a);
    var lab = PT.label(pad); if (lab) { var i = el('span', 'hint pad-bk', lab); i.title = 'BPM y tonalidad detectados'; op.box.appendChild(i); }
  };
})();
