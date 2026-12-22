/* SP Live Head — editor de muestra del pad (como en la SP-404MK2 y su app, pero con ratón o dedo):
 * forma de onda con START / END / LOOP TOP arrastrables, ONE SHOT · GATE · LOOP, REVERSE, LEVEL, PAN, PITCH, FINE,
 * MUTE GROUP, tocar cromático, RECORTAR (truncate), NORMALIZAR, borrar, mover/intercambiar y deshacer.
 * Solo lo que la SP sabe hacer con una muestra: sin efectos ni funciones nuevas.
 */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var E = SPL.sampleEd = {};
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  var undo = {};            // por pad: pila de estados de la muestra
  var view = {};            // por pad: [desde, hasta] en fotogramas
  var raf = 0;

  function snap(pad) { return { data: pad.data, frames: pad.frames, start: pad.start, end: pad.end, loopTop: pad.loopTop, sr: pad.sr, ch: pad.ch }; }
  E.pushUndo = function (pad) { (undo[pad.id] = undo[pad.id] || []).push(snap(pad)); if (undo[pad.id].length > 10) undo[pad.id].shift(); };
  E.canUndo = function (pad) { return !!(undo[pad.id] && undo[pad.id].length); };
  E.undo = function (pad) { var s = undo[pad.id] && undo[pad.id].pop(); if (!s) return false; Object.keys(s).forEach(function (k) { pad[k] = s[k]; }); pad.buf = null; pad.revBuf = null; view[pad.id] = null; return true; };
  E.resetView = function (pad) { view[pad.id] = null; };

  function fmtT(fr, sr) { return (fr / sr).toFixed(3).replace('.', ',') + ' s'; }

  /* box: contenedor; pad; h: { changed(pad, what), loadFile(), padOps:{...}, connected() } */
  E.render = function (box, P, pad, h) {
    cancelAnimationFrame(raf);
    box.innerHTML = '';
    var head = el('div', 'ed-head');
    var nm = el('input', 'ed-name'); nm.type = 'text'; nm.maxLength = 23; nm.value = pad.name || ''; nm.placeholder = 'Nombre';
    nm.onchange = function () { pad.name = nm.value.replace(/[^\x20-\x7eÀ-ſ]/g, '').slice(0, 23); h.changed(pad, 'name'); };
    head.appendChild(el('b', 'ed-id', pad.id)); head.appendChild(nm);
    if (h.groupSelect) { var gs = h.groupSelect(pad); gs.title = 'Canal de Ableton: los pads del mismo canal van a la misma pista al exportar'; head.appendChild(gs); }
    var info = el('small', 'ed-info'); head.appendChild(info);
    box.appendChild(head);
    if (pad.bufErr) box.appendChild(el('p', 'hint err', pad.bufErr));

    // ---- forma de onda ----
    var wv = el('div', 'wave'), cv = el('canvas'); wv.appendChild(cv); box.appendChild(wv);
    var zb = el('div', 'ed-zoom');
    var zAll = el('button', 'small', 'Todo'), zSel = el('button', 'small', 'Zoom S–E'), zIn = el('button', 'small', '＋'), zOut = el('button', 'small', '－');
    [zAll, zSel, zOut, zIn].forEach(function (b) { zb.appendChild(b); });
    var play = el('button', 'primary play-pad', '▶ Oír'); zb.appendChild(play);
    box.appendChild(zb);
    var g = cv.getContext('2d'), W = 0, H = 0, dpr = 1, peaks = null, peaksFor = null;
    function v() { var x = view[pad.id]; if (!x || x[1] > pad.frames) x = view[pad.id] = [0, pad.frames]; return x; }
    function X(f) { var r = v(); return (f - r[0]) / Math.max(1, r[1] - r[0]) * W; }
    function F(x) { var r = v(); return Math.round(r[0] + x / W * (r[1] - r[0])); }
    function size() {
      dpr = window.devicePixelRatio || 1; W = Math.max(100, wv.clientWidth); H = Math.max(80, wv.clientHeight);
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function computePeaks() {
      var b = pad.buf; if (!b) return null;
      var r = v(), n = Math.max(1, Math.floor(W)), step = (r[1] - r[0]) / n, out = new Float32Array(n * 2), chs = [];
      for (var c = 0; c < b.numberOfChannels; c++) chs.push(b.getChannelData(c));
      for (var i = 0; i < n; i++) {
        var a = Math.floor(r[0] + i * step), z = Math.max(a + 1, Math.floor(r[0] + (i + 1) * step)), mn = 0, mx = 0, inc = Math.max(1, Math.floor((z - a) / 400));
        for (var k = a; k < z && k < b.length; k += inc) for (var cc = 0; cc < chs.length; cc++) { var s = chs[cc][k]; if (s < mn) mn = s; if (s > mx) mx = s; }
        out[i * 2] = mn; out[i * 2 + 1] = mx;
      }
      return out;
    }
    var drawPos = -1, envOut = function () { };
    function draw() {
      if (!W) size();
      var key = pad.data && pad.data.length + ':' + v().join(':') + ':' + W + ':' + !!pad.buf;
      if (key !== peaksFor) { peaks = computePeaks(); peaksFor = key; }
      g.fillStyle = '#15110d'; g.fillRect(0, 0, W, H);
      if (!pad.buf) { g.fillStyle = '#7a6e62'; g.font = '13px system-ui'; g.fillText(pad.data ? 'Cargando la muestra…' : 'Pad vacío: carga un audio', 12, H / 2); return; }
      var xs = X(pad.start), xe = X(pad.end);
      g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, 0, Math.max(0, xs), H); g.fillRect(Math.min(W, xe), 0, W, H);
      g.fillStyle = '#2a2119'; g.fillRect(Math.max(0, xs), 0, Math.max(0, Math.min(W, xe) - Math.max(0, xs)), H);
      var mid = H / 2;
      g.fillStyle = '#ff8a3d';
      if (peaks) for (var i = 0; i < peaks.length / 2; i++) { var y0 = mid - peaks[i * 2 + 1] * mid * 0.95, y1 = mid - peaks[i * 2] * mid * 0.95; g.fillRect(i, y0, 1, Math.max(1, y1 - y0)); }
      function mark(f, col, lab, top) {
        var x = X(f); if (x < -2 || x > W + 2) return;
        g.fillStyle = col; g.fillRect(Math.round(x) - 1, 0, 2, H);
        g.beginPath(); if (top) { g.moveTo(x - 8, 0); g.lineTo(x + 8, 0); g.lineTo(x, 11); } else { g.moveTo(x - 9, H); g.lineTo(x + 9, H); g.lineTo(x, H - 13); } g.fill();
        g.font = 'bold 11px system-ui'; g.fillText(lab, Math.min(W - 12, Math.max(2, x + 4)), top ? 22 : H - 16);
      }
      drawEnv();
      mark(pad.start, '#f3efe9', 'S', false); mark(pad.end, '#f3efe9', 'E', false);
      if (pad.loop) mark(pad.loopTop, '#7bd389', 'L', true);
      if (drawPos >= 0) { g.fillStyle = '#ffd27a'; g.fillRect(Math.round(X(drawPos)), 0, 1.5, H); }
      info.textContent = fmtT(pad.end - pad.start, pad.sr) + ' de ' + fmtT(pad.frames, pad.sr) + ' · ' + (pad.sr / 1000) + ' kHz · ' + (pad.ch > 1 ? 'estéreo' : 'mono');
    }
    /* ENVELOPE sobre la onda, como la pantalla de la SP (SHIFT + PITCH/SPEED): sube desde S en ATTACK, llano y baja en RELEASE hasta
       el final de HOLD. Se arrastran sus tres puntos: A (fin de la subida), R (principio de la bajada) y H (dónde acaba lo que suena). */
    function envGeo() {
      var sr = pad.sr || 48000, span = Math.max(1, pad.end - pad.start), hold = pad.hold == null ? 100 : SPL.clamp(pad.hold, 1, 100);
      var len = Math.max(1, Math.round(span * hold / 100)), A = Math.min(len, M.envSec(pad.attack) * sr), R = Math.min(len, M.envSec(pad.release) * sr);
      var rev = !!pad.reverse && !pad.pingpong, o = rev ? pad.end : pad.start, d = rev ? -1 : 1;     // al revés empieza en E
      var fA = o + d * A, fH = o + d * len, fR = o + d * Math.max(len - R, Math.min(A, len));
      return { o: o, d: d, len: len, fA: fA, fR: fR, fH: fH, top: Math.round(H * 0.12), bot: Math.round(H * 0.9), mid: Math.round(H * 0.32) };   // H arriba: a media altura se sigue arrastrando E
    }
    function drawEnv() {
      var G = envGeo(), on = (pad.attack | 0) || (pad.release | 0) || (pad.hold != null && pad.hold < 100);
      g.save(); g.strokeStyle = on ? '#f3efe9' : 'rgba(243,239,233,.45)'; g.lineWidth = on ? 1.6 : 1; g.setLineDash(on ? [] : [3, 3]);
      g.beginPath(); g.moveTo(X(G.o), G.bot); g.lineTo(X(G.fA), G.top); g.lineTo(X(G.fR), G.top); g.lineTo(X(G.fH), G.bot); g.stroke(); g.setLineDash([]);
      [['A', G.fA, G.top], ['R', G.fR, G.top], ['H', G.fH, G.mid]].forEach(function (q) {
        var x = X(q[1]); if (x < -8 || x > W + 8) return;
        g.fillStyle = '#15110d'; g.fillRect(x - 6, q[2] - 6, 12, 12); g.strokeStyle = '#f3efe9'; g.lineWidth = 1.3; g.strokeRect(x - 6, q[2] - 6, 12, 12);
        g.fillStyle = '#f3efe9'; g.font = 'bold 9px system-ui'; g.fillText(q[0], x - 3, q[2] + 3);
      });
      g.restore();
    }
    function nearEnv(x, y) {
      if (!pad.buf) return null;
      var G = envGeo(), best = null, bd = 16;
      [['attack', G.fA, G.top], ['release', G.fR, G.top], ['hold', G.fH, G.mid]].forEach(function (q) {
        var dx = Math.abs(X(q[1]) - x), dy = Math.abs(q[2] - y); if (dy < (q[0] === 'hold' ? 11 : 16) && dx < bd) { bd = dx; best = q[0]; }
      });
      return best;
    }
    function envDrag(which, f) {
      var G = envGeo(), sr = pad.sr || 48000, span = Math.max(1, pad.end - pad.start), k = 127 / (M.ENV_SEC * sr);
      var fromO = Math.max(0, (f - G.o) * G.d);
      if (which === 'attack') pad.attack = SPL.clamp(Math.round(Math.min(fromO, G.len) * k), 0, 127);
      else if (which === 'release') pad.release = SPL.clamp(Math.round(Math.max(0, G.len - fromO) * k), 0, 127);
      else pad.hold = SPL.clamp(Math.round(fromO / span * 100), 1, 100);
    }
    // arrastrar marcadores (ratón o dedo)
    var drag = null;
    function near(x) {
      var c = [['start', X(pad.start)], ['end', X(pad.end)]];
      if (pad.loop) c.push(['loopTop', X(pad.loopTop)]);
      var best = null, bd = 22;
      c.forEach(function (m) { var d = Math.abs(m[1] - x); if (d < bd) { bd = d; best = m[0]; } });
      return best;
    }
    cv.addEventListener('pointerdown', function (e) {
      if (!pad.buf) return;
      var r = cv.getBoundingClientRect(), x = e.clientX - r.left, ev = nearEnv(x, e.clientY - r.top);
      if (ev) { drag = { env: ev, before: [pad.attack, pad.hold, pad.release] }; cv.setPointerCapture(e.pointerId); e.preventDefault(); return; }
      var which = near(x);
      if (!which) { which = Math.abs(x - X(pad.start)) < Math.abs(x - X(pad.end)) ? 'start' : 'end'; }
      drag = { which: which, before: snap(pad) };
      cv.setPointerCapture(e.pointerId); move(e); e.preventDefault();
    });
    function move(e) {
      if (!drag) return;
      var r = cv.getBoundingClientRect(), f = Math.max(0, Math.min(pad.frames, F(e.clientX - r.left)));
      if (drag.env) { envDrag(drag.env, f); draw(); envOut(); return; }
      if (drag.which === 'start') pad.start = Math.min(f, pad.end - 1);
      else if (drag.which === 'end') pad.end = Math.max(f, pad.start + 1);
      else pad.loopTop = Math.max(pad.start, Math.min(pad.end - 1, f));
      if (pad.loopTop < pad.start) pad.loopTop = pad.start;
      if (pad.loopTop >= pad.end) pad.loopTop = pad.start;
      draw();
    }
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointermove', function (e) { if (drag) return; var r = cv.getBoundingClientRect(); cv.style.cursor = nearEnv(e.clientX - r.left, e.clientY - r.top) ? 'ew-resize' : ''; });
    function up() { if (!drag) return; var d = drag; drag = null;
      if (d.env) { if (d.before.join() !== [pad.attack, pad.hold, pad.release].join()) { SPL.audio.previewStop(pad, true); h.changed(pad, 'env'); } return; }
      if (d.before.start !== pad.start || d.before.end !== pad.end || d.before.loopTop !== pad.loopTop) h.changed(pad, 'points'); }
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', function (e) {
      if (!pad.buf) return; e.preventDefault();
      var r = cv.getBoundingClientRect(), f = F(e.clientX - r.left), x = v(), span = (x[1] - x[0]) * (e.deltaY < 0 ? 0.8 : 1.25);
      span = Math.max(64, Math.min(pad.frames, span)); var a = Math.round(f - (f - x[0]) * span / (x[1] - x[0]));
      a = Math.max(0, Math.min(pad.frames - span, a)); view[pad.id] = [a, a + span]; draw();
    }, { passive: false });
    zAll.onclick = function () { view[pad.id] = [0, pad.frames]; draw(); };
    zSel.onclick = function () { var m = Math.round((pad.end - pad.start) * 0.04); view[pad.id] = [Math.max(0, pad.start - m), Math.min(pad.frames, pad.end + m)]; draw(); };
    zIn.onclick = function () { var x = v(), c = (pad.start + pad.end) / 2, s = Math.max(64, (x[1] - x[0]) / 2); view[pad.id] = [Math.max(0, Math.round(c - s / 2)), Math.min(pad.frames, Math.round(c + s / 2))]; draw(); };
    zOut.onclick = function () { var x = v(), c = (x[0] + x[1]) / 2, s = Math.min(pad.frames, (x[1] - x[0]) * 2); var a = Math.max(0, Math.min(pad.frames - s, Math.round(c - s / 2))); view[pad.id] = [a, a + s]; draw(); };
    play.onpointerdown = function (e) {
      e.preventDefault(); if (!pad.buf) return;
      SPL.audio.previewStart(pad, 0);
      var stop = function () { SPL.audio.previewStop(pad); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
      window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
      anim();
    };
    function anim() { drawPos = SPL.audio.previewPos(pad); draw(); if (drawPos >= 0 && document.body.contains(cv)) raf = requestAnimationFrame(anim); else { drawPos = -1; draw(); } }

    // ---- ajustes ----
    var grid = el('div', 'ed-grid');
    var seg = el('div', 'seg');
    // como en la SP: GATE y LOOP se encienden por separado; con los dos apagados el pad es ONE SHOT (lo normal)
    var MCH = SPL.MACHINE, FEAT = MCH.feat || {};
    [['oneshot', 'ONE SHOT'], ['gate', MCH.gateLabel || 'GATE'], ['loop', 'LOOP']].forEach(function (m) {
      var on = m[0] === 'oneshot' ? M.isOneShot(pad) : !!pad[m[0]];
      var b = el('button', on ? 'on' : '', m[1]);
      b.onclick = function () {
        SPL.audio.previewStop(pad, true);
        if (m[0] === 'oneshot') { pad.gate = false; pad.loop = false; }
        else pad[m[0]] = !pad[m[0]];
        if (pad.loop && !(pad.loopTop >= pad.start && pad.loopTop < pad.end)) pad.loopTop = pad.start;
        h.changed(pad, 'mode'); E.render(box, P, pad, h);
      };
      seg.appendChild(b);
    });
    grid.appendChild(row('Disparo', seg));
    var rv = check('REVERSE', pad.reverse, function (on) { pad.reverse = on; SPL.audio.previewStop(pad, true); h.changed(pad, 'reverse'); });
    var pp = check('PING-PONG', !!pad.pingpong, function (on) { pad.pingpong = on; SPL.audio.previewStop(pad, true); h.changed(pad, 'reverse'); });
    pp.title = 'Como el Play Mode de la SP: de S a E y vuelta (con REVERSE, al revés); con LOOP rebota';
    var cr = check('Tocar cromático', !!pad.chromatic, function (on) { h.setChromatic(pad, on); });
    var r2 = el('div', 'ed-checks'); r2.appendChild(rv); if (FEAT.pingpong !== false) r2.appendChild(pp); r2.appendChild(cr); grid.appendChild(row('', r2));
    grid.appendChild(slider('LEVEL', 0, 127, 1, pad.level == null ? M.LEVEL_DEF : pad.level, MCH.levelScale === 'mpc' ? function (x) { var d = M.levelDb(x); return x + ' · ' + (isFinite(d) ? (d > 0 ? '+' : '') + d.toFixed(1).replace('.', ',') + ' dB' : '−∞'); } : function (x) { return String(x); }, function (x) { pad.level = x; }, 'level'));
    grid.appendChild(slider('PAN', -50, 50, 1, pad.pan || 0, function (x) { return x === 0 ? 'C' : (x < 0 ? 'L' + (-x) : 'R' + x); }, function (x) { pad.pan = x; }, 'pan'));
    grid.appendChild(slider('PITCH', -(MCH.pitchRange || 12), MCH.pitchRange || 12, 1, pad.pitch || 0, function (x) { return (x > 0 ? '+' : '') + x + ' st'; }, function (x) { pad.pitch = x; }, 'pitch'));
    grid.appendChild(slider('FINE', -100, 100, 1, pad.fine || 0, function (x) { return (x > 0 ? '+' : '') + x + ' c'; }, function (x) { pad.fine = x; }, 'fine'));
    var mg = el('select');
    for (var i = 0; i <= (MCH.muteMax || 10); i++) { var o = el('option', null, i ? String(i) : 'Off'); o.value = i; if ((pad.mute | 0) === i) o.selected = true; mg.appendChild(o); }
    mg.onchange = function () { pad.mute = Number(mg.value); h.changed(pad, 'mute'); };
    grid.appendChild(row('MUTE GROUP', mg));
    // bus de efectos (REMAIN + PAD en la SP, manual v5.50 p. 161): palabra 20 = 0 DRY, 1 BUS 1, 2 BUS 2
    var bs = el('select'); bs.className = 'ed-bus';
    M.BUS_NAMES.forEach(function (n, i) { var o = el('option', null, n); o.value = i; if (M.busOf(pad) === i) o.selected = true; bs.appendChild(o); });
    bs.onchange = function () { pad.bus = Number(bs.value); h.changed(pad, 'bus'); };
    if (FEAT.bus !== false) grid.appendChild(row('BUS FX', bs));
    // color del pad (Melodee y la MPC lo guardan; va a Ableton como color de la cadena del Drum Rack)
    var cw = el('div', 'ed-color'), ci = el('input'); ci.type = 'color'; ci.value = M.colorHex(pad.color) || '#2ac2ff'; ci.title = 'Elegir color';
    var setColor = function (c) { pad.color = c; h.changed(pad, 'color'); E.render(box, P, pad, h); };
    ci.onchange = function () { setColor(M.colorFromHex(ci.value)); };
    cw.appendChild(ci);
    ['FF3636', 'FFA529', 'FFC145', '5FD97A', '2AC2FF', '6F8CFF', 'B677C6', 'F06FD8'].forEach(function (hx) {
      var c = parseInt(hx, 16), b = el('button', 'sw' + (pad.color === c ? ' on' : '')); b.style.background = '#' + hx; b.title = '#' + hx;
      b.onclick = function () { setColor(c); }; cw.appendChild(b);
    });
    var nc = el('button', 'small', 'Sin color'); nc.disabled = pad.color == null; nc.onclick = function () { setColor(null); }; cw.appendChild(nc);
    grid.appendChild(row('COLOR', cw));
    // STRETCH (como el «Stretch» de Koala y el Warp de la MPC): la parte que suena dura N negras al tempo, sin cambiar el tono
    if (SPL.stretch) {
      var ST = SPL.stretch, bpmNow = SPL.audio.stretchBpm(), on = ST.on(pad);
      var sw = el('div', 'ed-color ed-stretch'), tg = el('button', 'small' + (on ? ' on' : ''), on ? 'Activado' : 'Apagado');
      var bi = el('input'); bi.type = 'number'; bi.min = '0.25'; bi.max = '512'; bi.step = '0.25'; bi.style.width = '70px';
      bi.value = on ? pad.stretch.beats : ST.guessBeats(pad, bpmNow); bi.title = 'Negras que dura la parte que suena';
      var setSt = function (v) { pad.stretch = v; h.changed(pad, 'stretch'); E.render(box, P, pad, h); };
      tg.onclick = function () { setSt(on ? null : { beats: Math.max(0.25, Number(bi.value) || ST.guessBeats(pad, bpmNow)) }); };
      bi.onchange = function () { var v = Number(bi.value); if (v > 0 && on) setSt({ beats: Math.min(512, v) }); };
      sw.appendChild(tg); sw.appendChild(bi); sw.appendChild(el('span', 'hint', 'negras'));
      [1, 2, 4, 8, 16].forEach(function (n) { var b = el('button', 'small' + (on && Number(pad.stretch.beats) === n ? ' on' : ''), String(n)); b.onclick = function () { bi.value = n; setSt({ beats: n }); }; sw.appendChild(b); });
      if (on) sw.appendChild(el('span', 'hint', 'muestra a ' + (Math.round(ST.sampleBpm(pad) * 10) / 10) + ' BPM → suena a ' + (Math.round(bpmNow * 10) / 10)));
      grid.appendChild(row('STRETCH', sw));
    }
    // ENVELOPE como en la SP (SHIFT + PITCH/SPEED; manual v5.50 p. 161): ATTACK y RELEASE 0–127 (127 = 3 s), HOLD 1–100 %
    var secs = function (x) { return x ? (x / 127 * SPL.model.ENV_SEC).toFixed(2).replace('.', ',') + ' s' : '0'; };
    var envRows = [
      slider('ATTACK', 0, 127, 1, pad.attack | 0, function (x) { return x + ' · ' + secs(x); }, function (x) { pad.attack = x; draw(); }, 'env', 0),
      slider('HOLD', 1, 100, 1, pad.hold == null ? 100 : pad.hold, function (x) { return x + ' %'; }, function (x) { pad.hold = x; draw(); }, 'env', 100),
      slider('RELEASE', 0, 127, 1, pad.release | 0, function (x) { return x + ' · ' + secs(x); }, function (x) { pad.release = x; draw(); }, 'env', 0)];
    envRows.forEach(function (r, k) { if (k === 1 && FEAT.hold === false) r.hidden = true; grid.appendChild(r); });
    envOut = function () {               // al arrastrar A/H/R en la onda, los deslizadores lo siguen
      [[0, pad.attack | 0, secs], [1, pad.hold == null ? 100 : pad.hold, function (x) { return x + ' %'; }], [2, pad.release | 0, secs]].forEach(function (q) {
        var rr = envRows[q[0]], inp = rr.querySelector('input'), out = rr.querySelector('output'); inp.value = q[1];
        out.textContent = q[0] === 1 ? q[1] + ' %' : q[1] + ' · ' + secs(q[1]);
      });
    };
    var w = pad.spRaw || [];
    if (MCH.id === 'sp' && w.length > 21) {
      var info = el('p', 'hint', 'Otros ajustes de la SP (se conservan al guardar y enviar): efecto del pad ' + (w[6] ? 'sí' : 'no') +
        ' · PAD LINK ' + ((w[19] >>> 0) || 'no') + ' · ROLL ' + (w[21] >>> 0) + '.');
      grid.appendChild(info);
    }
    box.appendChild(grid);
    box.appendChild(el('p', 'hint', M.isOneShot(pad) ? 'ONE SHOT (por defecto): suena entera, de S a E, al disparar.'
      : pad.gate && pad.loop ? 'GATE + LOOP: suena en bucle (de S a E y luego desde L) mientras se pulsa o mientras dura la nota.'
      : pad.gate ? 'GATE: suena mientras se pulsa o mientras dura la nota (como mucho hasta E).'
      : 'LOOP (sin GATE): un toque lo pone en bucle y sigue sonando hasta que vuelves a tocar el pad.'));

    // ---- operaciones ----
    var ops = el('div', 'ed-ops');
    function op(label, title, fn, cls) { var b = el('button', cls || '', label); b.title = title; b.onclick = fn; ops.appendChild(b); return b; }
    op('📂 Cargar audio', 'Cargar un WAV, AIFF, MP3 o FLAC en este pad', function () { h.loadFile(pad); });
    op('✂ Recortar', 'TRUNCATE: deja solo lo que hay entre S y E (como en la SP)', async function () {
      try { E.pushUndo(pad); M.truncate(pad); view[pad.id] = null; await SPL.audio.preparePad(P, pad); h.changed(pad, 'data', 'truncate'); E.render(box, P, pad, h); SPL.toast('Muestra recortada', 'ok'); } catch (e) { SPL.toast(e.message, 'warn'); }
    });
    op('📈 Normalizar', 'NORMALIZE: sube el volumen hasta el máximo sin saturar', async function () {
      try { E.pushUndo(pad); var db = M.normalize(pad); await SPL.audio.preparePad(P, pad); h.changed(pad, 'data', 'normalize'); E.render(box, P, pad, h); SPL.toast('Normalizada (+' + db.toFixed(1).replace('.', ',') + ' dB)', 'ok'); } catch (e) { SPL.toast(e.message, 'warn'); }
    });
    var ub = op('↶ Deshacer', 'Deshace recortar, normalizar o cargar', async function () { if (E.undo(pad)) { await SPL.audio.preparePad(P, pad); h.changed(pad, 'data', 'undo'); E.render(box, P, pad, h); } });
    ub.disabled = !E.canUndo(pad);
    op('⧉ Copiar / mover…', 'Copiar o mover este pad a otro (con o sin su secuencia; también arrastrándolo)', function () { h.copyMove(pad); });
    if (SPL.padTools) { op.box = ops; SPL.padTools.editorOps(op, P, pad, Object.assign({}, h, { rerender: function () { E.render(box, P, pad, h); } }), box); }
    op('🗑 Borrar', 'Vaciar el pad (sus notas se quedan en los patrones)', function () { h.clearPad(pad); }, 'danger');
    box.appendChild(ops);
    if (h.extra) h.extra(box, pad);

    function row(label, node) { var r = el('div', 'ed-row'); r.appendChild(el('label', null, label)); r.appendChild(node); return r; }
    function check(label, on, fn) { var l = el('label', 'chk'), c = el('input'); c.type = 'checkbox'; c.checked = on; c.onchange = function () { fn(c.checked); }; l.appendChild(c); l.appendChild(document.createTextNode(' ' + label)); return l; }
    function slider(label, min, max, step, value, show, set, what, def) {
      var w = el('div', 'ed-sl'), r = el('input'), o = el('output');
      r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = value; o.textContent = show(Number(value));
      r.oninput = function () { set(Number(r.value)); o.textContent = show(Number(r.value)); };
      r.onchange = function () { h.changed(pad, what); };
      r.ondblclick = function () { var d = def != null ? def : what === 'level' ? 127 : 0; r.value = d; set(d); o.textContent = show(d); h.changed(pad, what); };
      w.appendChild(r); w.appendChild(o);
      return row(label, w);
    }
    requestAnimationFrame(function () { size(); draw(); });
    if (!pad.buf && pad.data) SPL.audio.preparePad(P, pad).then(function () { peaksFor = null; draw(); });
    E._redraw = function () { size(); peaksFor = null; draw(); };
  };
  window.addEventListener('resize', function () { if (E._redraw) E._redraw(); });
})();
