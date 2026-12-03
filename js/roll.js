/* SP Live Head — piano roll (canvas) con carril de velocidad.
 * Pista de Drum Rack: 16 filas = 16 pads. Pista cromática: filas de semitonos alrededor de la nota 60. */
(function () {
  'use strict';
  var SPL = window.SPL;
  var R = SPL.roll = {};
  var LABEL_W = 156, RULER_H = 26, VEL_H = 74, PAD_Y = 6, NARROW = false;
  var touches = new Map(), pinch = null;   // dos dedos: zoom (pellizcar) y desplazar
  var NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var wrap, scroller, spacer, cv, g, dpr = 1, W = 0, H = 0;
  var C = { bg: '#15110d', row: '#1b1612', rowAlt: '#201a15', rowBlack: '#17120e', bar: '#5a4a3a', beat: '#3a3026', sub: '#28211b', text: '#d8cfc4', dim: '#7a6e62', accent: '#ff7a1a', play: '#ffd27a' };
  var drag = null, rects = [], model = null, raf = 0;

  R.init = function (container) {
    wrap = container;
    wrap.innerHTML = '';
    scroller = document.createElement('div'); scroller.className = 'roll-scroll';
    spacer = document.createElement('div'); spacer.className = 'roll-spacer';
    cv = document.createElement('canvas'); cv.className = 'roll-cv';
    scroller.appendChild(spacer); scroller.appendChild(cv); wrap.appendChild(scroller);
    g = cv.getContext('2d');
    scroller.addEventListener('scroll', R.redraw);
    new ResizeObserver(function () { R.layout(); }).observe(scroller);
    cv.addEventListener('pointerdown', function (e) { if (touchDown(e)) return; down(e); });
    cv.addEventListener('pointermove', function (e) { if (touchMove(e)) return; move(e); });
    cv.addEventListener('pointerup', function (e) { touchUp(e); up(e); });
    cv.addEventListener('pointercancel', function (e) { touchUp(e); up(e); });
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    cv.addEventListener('wheel', function (e) {
      if (e.ctrlKey || e.metaKey) {                      // zoom horizontal con Ctrl/Cmd + rueda
        e.preventDefault();
        var S = SPL.state; S.ppb = SPL.clamp(S.ppb * (e.deltaY < 0 ? 1.12 : 0.89), 14, 400);
        if (SPL.ui && SPL.ui.syncZoom) SPL.ui.syncZoom();
        R.layout();
      }
    }, { passive: false });
    R.layout();
  };

  // ---- modelo de filas según la pista ----
  function buildModel() {
    var S = SPL.state, P = S.P, pat = S.pat, T = P && SPL.model.trackByIdx(P, S.trackIdx);
    if (!T || !pat) return null;
    var m = { T: T, pat: pat, kind: T.kind };
    if (T.kind === 'drum') {
      m.n = 16; m.rowH = 24;
      m.keyAt = function (i) { return SPL.model.padNote(i); };
      m.rowOf = function (k) { return SPL.model.padIndexFromNote(k); };
      m.label = function (i) {
        var p = P.padById[SPL.padLabel(T.bank || 'A', i)];
        return { a: String(i + 1).padStart(2, '0'), b: p ? p.name : '—', dim: !p };
      };
    } else {
      var lo = 45, hi = 75;
      (pat.clips[T.idx] || []).forEach(function (n) { lo = Math.min(lo, n.k - 1); hi = Math.max(hi, n.k + 1); });
      m.n = hi - lo + 1; m.rowH = 19;
      m.keyAt = function (i) { return hi - i; };
      m.rowOf = function (k) { return hi - k; };
      m.label = function (i) {
        var k = hi - i, s = k - 60;
        return { a: NAMES[((k % 12) + 12) % 12] + (Math.floor(k / 12) - 2), b: (s > 0 ? '+' : '') + s, dim: false, black: NAMES[((k % 12) + 12) % 12].length > 1, root: k === 60 };
      };
    }
    return m;
  }
  R.model = function () { return model; };
  R.geom = function () { return { LABEL_W: LABEL_W, RULER_H: RULER_H, VEL_H: VEL_H, PAD_Y: PAD_Y, rowH: model ? model.rowH : 0, n: model ? model.n : 0, ppb: SPL.state.ppb, canvas: cv }; };

  R.layout = function () {
    if (!scroller) return;
    var S = SPL.state;
    model = buildModel();
    W = scroller.clientWidth; H = scroller.clientHeight;
    NARROW = W < 640;                                   // móvil: columna de nombres estrecha para dejar sitio a la rejilla
    LABEL_W = !NARROW ? 156 : (model && model.kind === 'chrom' ? 66 : 104);
    dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    if (model) {
      var avail = H - RULER_H - VEL_H - PAD_Y - 2;
      model.rowH = Math.max(model.rowH, Math.min(model.kind === 'drum' ? 40 : 26, Math.floor(avail / model.n)));
      model.rowH = Math.round(SPL.clamp(model.rowH * (S.rowZoom || 1), 10, 72));
      spacer.style.width = (LABEL_W + model.pat.beats * S.ppb + 40) + 'px';
      spacer.style.height = (RULER_H + model.n * model.rowH + PAD_Y + VEL_H) + 'px';
    } else { spacer.style.width = '1px'; spacer.style.height = '1px'; }
    R.redraw();
  };

  R.redraw = function () {
    if (raf) return;
    raf = requestAnimationFrame(function () { raf = 0; draw(); });
  };
  R.drawNow = function () { if (raf) { cancelAnimationFrame(raf); raf = 0; } draw(); };

  function gridStep() {
    var gb = SPL.edit.gridBeats(SPL.state.grid);
    return gb > 0 ? gb : 0.25;
  }

  function draw() {
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
    rects = [];
    if (!model) {
      g.fillStyle = C.dim; g.font = '14px system-ui, sans-serif';
      g.fillText('Abre un proyecto y elige un patrón', 24, 40);
      return;
    }
    var S = SPL.state, m = model, pat = m.pat, ppb = S.ppb;
    var sx = scroller.scrollLeft, sy = scroller.scrollTop;
    var gy0 = RULER_H, gy1 = RULER_H + m.n * m.rowH;           // zona de filas (sin desplazar)
    var X = function (beat) { return LABEL_W + beat * ppb - sx; };
    var Y = function (row) { return gy0 + row * m.rowH - sy; };

    // filas
    for (var i = 0; i < m.n; i++) {
      var y = Y(i);
      if (y > H || y + m.rowH < 0) continue;
      var lb = m.label(i);
      g.fillStyle = m.kind === 'chrom' ? (lb.black ? C.rowBlack : C.rowAlt) : (i % 2 ? C.rowAlt : C.row);
      if (lb.root) g.fillStyle = '#2a2119';
      g.fillRect(LABEL_W, y, W - LABEL_W, m.rowH);
      g.fillStyle = '#0f0c09'; g.fillRect(LABEL_W, y + m.rowH - 1, W - LABEL_W, 1);
    }
    // rejilla vertical
    var step = gridStep(), bpb = pat.tsNum * 4 / pat.tsDen;
    var b0 = Math.max(0, Math.floor((sx) / ppb)), b1 = Math.min(pat.beats, Math.ceil((sx + W) / ppb) + 1);
    var minPx = 7;
    var sub = step;
    while (sub * ppb < minPx) sub *= 2;
    for (var b = Math.floor(b0 / sub) * sub; b <= b1 + 1e-6; b += sub) {
      var x = X(b);
      if (x < LABEL_W || x > W) continue;
      var isBeat = Math.abs(b - Math.round(b)) < 1e-6, isBar = Math.abs(b / bpb - Math.round(b / bpb)) < 1e-6;
      g.fillStyle = isBar ? C.bar : isBeat ? C.beat : C.sub;
      g.fillRect(Math.round(x), gy0, 1, Math.max(0, Math.min(H, gy1 - sy) - gy0));
    }
    // final del patrón
    var xe = X(pat.beats);
    if (xe < W) { g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(Math.max(xe, LABEL_W), gy0, W - Math.max(xe, LABEL_W), H - gy0); g.fillStyle = C.accent; g.fillRect(Math.round(xe), gy0, 2, H - gy0); }

    // notas
    var notes = pat.clips[m.T.idx] || [];
    notes.forEach(function (n) {
      var row = m.rowOf(n.k);
      if (row < 0 || row >= m.n) return;
      var x = X(n.t), w = Math.max(4, n.d * ppb - 1), y = Y(row) + 2, h = m.rowH - 4;
      rects.push({ n: n, x: x, y: y, w: w, h: h, row: row });
      if (x + w < LABEL_W || x > W || y + h < gy0 || y > H) return;
      var sel = S.sel.has(n);
      g.globalAlpha = 0.42 + 0.58 * (n.v / 127);
      g.fillStyle = sel ? '#ffd27a' : m.T.css;
      roundRect(x, y, w, h, 3); g.fill();
      g.globalAlpha = 1;
      if (sel) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; roundRect(x, y, w, h, 3); g.stroke(); }
      g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x + w - 4, y + 2, 2, h - 4);
    });

    // carril de velocidad
    var vy0 = gy1 + PAD_Y - sy, vh = VEL_H - 10;
    g.fillStyle = '#0f0c09'; g.fillRect(LABEL_W, vy0 - 4, W - LABEL_W, VEL_H);
    g.fillStyle = '#18130f'; g.fillRect(LABEL_W, vy0, W - LABEL_W, vh);
    rects.forEach(function (r) {
      var x = r.x, hh = Math.max(2, vh * r.n.v / 127);
      if (x < LABEL_W - 4 || x > W) return;
      var sel = S.sel.has(r.n);
      g.fillStyle = sel ? '#ffd27a' : m.T.css; g.globalAlpha = sel ? 1 : 0.85;
      g.fillRect(Math.round(x), vy0 + vh - hh, 4, hh);
      g.globalAlpha = 1;
      g.fillRect(Math.round(x) - 2, vy0 + vh - hh - 1, 8, 3);
    });

    // cursor de reproducción
    if (SPL.audio.player.playing && SPL.audio.player.pat === pat) {
      var px = X(SPL.audio.player.position());
      if (px >= LABEL_W && px <= W) { g.fillStyle = C.play; g.fillRect(Math.round(px), 0, 2, H); }
    }

    // regla
    g.fillStyle = '#0f0c09'; g.fillRect(0, 0, W, RULER_H);
    g.fillStyle = C.text; g.font = '11px system-ui, sans-serif'; g.textBaseline = 'middle';
    for (var bb = 0; bb < pat.beats - 1e-6; bb += bpb) {
      var rx = X(bb);
      if (rx < LABEL_W - 40 || rx > W) continue;
      g.fillStyle = C.bar; g.fillRect(Math.round(rx), 4, 1, RULER_H - 4);
      g.fillStyle = C.text; if (rx >= LABEL_W) g.fillText(String(Math.round(bb / bpb) + 1), rx + 4, 13);
    }

    // etiquetas (columna fija)
    g.fillStyle = '#120e0b'; g.fillRect(0, 0, LABEL_W, H);
    for (var j = 0; j < m.n; j++) {
      var ly = Y(j);
      if (ly > H || ly + m.rowH < RULER_H) continue;
      var L = m.label(j);
      var hl = (m.kind === 'drum' && SPL.state.padId === SPL.padLabel(m.T.bank || 'A', j));
      g.fillStyle = hl ? '#2a2315' : (m.kind === 'chrom' ? (L.black ? '#15110d' : '#211b16') : (j % 2 ? '#1b1612' : '#18130f'));
      g.fillRect(0, ly, LABEL_W - 1, m.rowH - 1);
      g.fillStyle = L.dim ? C.dim : (hl ? C.accent : C.text); g.font = '600 11px system-ui, sans-serif'; g.textBaseline = 'middle';
      var lx = NARROW ? 5 : 8, bx = NARROW ? (m.kind === 'chrom' ? 36 : 25) : 40;
      g.fillText(L.a, lx, ly + m.rowH / 2);
      g.font = (NARROW ? '10px' : '11px') + ' system-ui, sans-serif'; g.fillStyle = L.dim ? '#5a5046' : '#b3a79a';
      var txt = L.b; while (txt.length > 3 && g.measureText(txt).width > LABEL_W - bx - 6) txt = txt.slice(0, -2);
      g.fillText(txt === L.b ? txt : txt + '…', bx, ly + m.rowH / 2);
    }
    g.fillStyle = '#120e0b'; g.fillRect(0, 0, LABEL_W, RULER_H);
    g.fillStyle = C.dim; g.font = '10px system-ui, sans-serif'; g.fillText(m.kind === 'drum' ? 'PAD' : (NARROW ? 'NOTA' : 'NOTA / SEMITONO'), NARROW ? 5 : 8, 13);
    g.fillStyle = '#120e0b'; g.fillRect(0, vy0 - 4, LABEL_W, VEL_H);
    g.fillStyle = C.dim; g.fillText(NARROW ? 'VEL.' : 'VELOCIDAD', NARROW ? 5 : 8, vy0 + 10);
    g.fillStyle = '#3a3229'; g.fillRect(LABEL_W - 1, 0, 1, H);
  }

  function roundRect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  // ---- interacción ----
  function pos(e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function beatAt(x) { return (x - LABEL_W + scroller.scrollLeft) / SPL.state.ppb; }
  function rowAt(y) { return Math.floor((y - RULER_H + scroller.scrollTop) / model.rowH); }
  function snapBeat(b, mode) {
    var gb = SPL.edit.gridBeats(SPL.state.grid);
    if (!(gb > 0)) return b;
    return mode === 'ceil' ? Math.ceil(b / gb - 1e-6) * gb : Math.round(b / gb) * gb;
  }
  function noteAt(x, y) {
    for (var i = rects.length - 1; i >= 0; i--) {
      var r = rects[i];
      if (x >= r.x && x <= r.x + Math.max(r.w, 6) && y >= r.y && y <= r.y + r.h) return r;
    }
    return null;
  }
  function velAt(x) {
    var best = null, bd = 9;
    rects.forEach(function (r) { var d = Math.abs(x - (r.x + 2)); if (d < bd) { bd = d; best = r; } });
    return best;
  }

  function down(e) {
    if (!model) return;
    R.drawNow();                       // rects al día aunque el redibujado esté pendiente
    var S = SPL.state, p = pos(e), m = model, pat = m.pat, notes = pat.clips[m.T.idx] || (pat.clips[m.T.idx] = []);
    cv.setPointerCapture(e.pointerId);
    var gy1 = RULER_H + m.n * m.rowH - scroller.scrollTop;
    if (p.y < RULER_H) return;
    // etiqueta de fila: escuchar el pad
    if (p.x < LABEL_W) {
      var rr = rowAt(p.y);
      if (rr >= 0 && rr < m.n) SPL.ui.auditionRow(m, rr);
      return;
    }
    var before = SPL.edit.snapshot(pat);
    // carril de velocidad
    if (p.y >= gy1 + PAD_Y - 4) {
      var vr = velAt(p.x);
      if (vr) {
        drag = { type: 'vel', before: before, note: vr.n, vy0: gy1 + PAD_Y, vh: VEL_H - 10 };
        if (!S.sel.has(vr.n)) { if (!e.shiftKey) S.sel.clear(); S.sel.add(vr.n); }
        setVel(p.y);
      }
      return;
    }
    var hit = noteAt(p.x, p.y);
    if (S.tool === 'erase' || e.button === 2) {
      if (hit) { removeNote(hit.n); SPL.edit.commit(pat, before); SPL.ui.changed(); }
      return;
    }
    if (hit) {
      if (e.shiftKey) { if (S.sel.has(hit.n)) S.sel.delete(hit.n); else S.sel.add(hit.n); R.redraw(); drag = null; return; }
      if (!S.sel.has(hit.n)) { S.sel.clear(); S.sel.add(hit.n); }
      var nearEnd = p.x > hit.x + hit.w - 7 && hit.w > 10;
      drag = {
        type: nearEnd ? 'resize' : 'move', before: before, anchor: hit.n, startBeat: beatAt(p.x), startRow: rowAt(p.y),
        orig: new Map(Array.from(S.sel).map(function (n) { return [n, { t: n.t, d: n.d, k: n.k }]; })), moved: false
      };
      SPL.audio.previewNote(S.P, m.T, hit.n);
      R.redraw(); return;
    }
    // vacío: crear una nota
    var row = rowAt(p.y);
    if (row < 0 || row >= m.n) { S.sel.clear(); R.redraw(); return; }
    var key = m.keyAt(row);
    if (m.kind === 'drum' && !S.P.padById[SPL.padLabel(m.T.bank || 'A', row)]) { SPL.toast('Ese pad no tiene muestra en el proyecto', 'warn'); return; }
    var gb = SPL.edit.gridBeats(S.grid), len = S.lastLen || (gb > 0 ? gb : 0.25);
    var t = Math.max(0, Math.min(pat.beats - 0.01, snapBeat(beatAt(p.x))));
    if (t >= pat.beats - 1e-6) t = pat.beats - (gb > 0 ? gb : 0.25);
    var nn = { t: Math.max(0, t), d: Math.min(len, pat.beats - t), v: S.lastVel || 100, k: key };
    notes.push(nn);
    S.sel.clear(); S.sel.add(nn);
    SPL.audio.previewNote(S.P, m.T, nn);
    drag = { type: 'resize', before: before, anchor: nn, startBeat: beatAt(p.x), startRow: row, orig: new Map([[nn, { t: nn.t, d: nn.d, k: nn.k }]]), moved: true, created: true };
    SPL.ui.changedLive();
    R.redraw();
  }

  // ---- dos dedos: pellizcar = zoom (horizontal: tiempo; vertical: alto de las filas), arrastrar = desplazar ----
  function touchDown(e) {
    if (e.pointerType !== 'touch') return false;
    touches.set(e.pointerId, pos(e));
    if (touches.size < 2) return false;
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* nada */ }
    if (touches.size === 2 && model) {
      if (drag) {                                       // el primer dedo pudo crear o mover una nota: se deshace
        SPL.edit.restore(model.pat, drag.before); SPL.state.sel.clear(); drag = null;
        R.layout(); SPL.ui.changedLive();
      }
      var S = SPL.state, a = Array.from(touches.values()), cx = (a[0].x + a[1].x) / 2, cy = (a[0].y + a[1].y) / 2;
      pinch = { dx: Math.abs(a[0].x - a[1].x), dy: Math.abs(a[0].y - a[1].y), ppb: S.ppb, rz: S.rowZoom || 1, rowH: model.rowH,
        beat: (cx - LABEL_W + scroller.scrollLeft) / S.ppb, row: (cy - RULER_H + scroller.scrollTop) / model.rowH };
    }
    return true;
  }
  function touchMove(e) {
    if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return false;
    touches.set(e.pointerId, pos(e));
    if (!pinch) return touches.size >= 2;
    if (touches.size < 2) return true;
    var S = SPL.state, a = Array.from(touches.values()), cx = (a[0].x + a[1].x) / 2, cy = (a[0].y + a[1].y) / 2;
    var dx = Math.abs(a[0].x - a[1].x), dy = Math.abs(a[0].y - a[1].y);
    if (pinch.dx > 40) S.ppb = SPL.clamp(pinch.ppb * dx / pinch.dx, 14, 400);
    if (pinch.dy > 40) S.rowZoom = SPL.clamp(pinch.rz * dy / pinch.dy, 0.4, 3);
    if (SPL.ui && SPL.ui.syncZoom) SPL.ui.syncZoom();
    R.layout();
    scroller.scrollLeft = Math.max(0, pinch.beat * S.ppb - (cx - LABEL_W));
    scroller.scrollTop = Math.max(0, pinch.row * model.rowH - (cy - RULER_H));
    R.drawNow();
    return true;
  }
  function touchUp(e) {
    if (e.pointerType !== 'touch') return;
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
  }
  R.touchState = function () { return { touches: touches.size, pinch: !!pinch }; };

  function removeNote(n) {
    var notes = model.pat.clips[model.T.idx] || [], i = notes.indexOf(n);
    if (i >= 0) notes.splice(i, 1);
    SPL.state.sel.delete(n);
  }
  R.deleteSelected = function () {
    var S = SPL.state;
    if (!model || !S.sel.size) return false;
    var before = SPL.edit.snapshot(model.pat);
    Array.from(S.sel).forEach(function (n) { removeNote(n); });
    SPL.edit.commit(model.pat, before);
    SPL.ui.changed();
    return true;
  };
  R.selectAll = function () {
    var S = SPL.state;
    if (!model) return;
    S.sel.clear();
    (model.pat.clips[model.T.idx] || []).forEach(function (n) { S.sel.add(n); });
    R.redraw();
  };

  function setVel(y) {
    var d = drag, v = SPL.clamp(Math.round(127 * (1 - (y - d.vy0) / d.vh)), 1, 127);
    var S = SPL.state;
    S.sel.forEach(function (n) { n.v = v; });
    S.lastVel = v;
    drag.moved = true;
    SPL.ui.changedLive();
    R.redraw();
  }

  function move(e) {
    if (!drag || !model) return;
    var S = SPL.state, p = pos(e), m = model, pat = m.pat;
    if (drag.type === 'vel') { setVel(p.y); return; }
    var Lb = pat.beats, gb = SPL.edit.gridBeats(S.grid);
    if (drag.type === 'move') {
      var a = drag.orig.get(drag.anchor);
      var dt = snapBeat(a.t + (beatAt(p.x) - drag.startBeat)) - a.t;
      var dr = rowAt(p.y) - drag.startRow;
      var minT = Infinity, maxEnd = -Infinity;
      drag.orig.forEach(function (o) { minT = Math.min(minT, o.t); maxEnd = Math.max(maxEnd, o.t); });
      dt = Math.max(dt, -minT); dt = Math.min(dt, Lb - 0.01 - maxEnd);
      drag.orig.forEach(function (o, n) {
        n.t = o.t + dt;
        if (dr !== 0) {
          var r0 = m.rowOf(o.k), r1 = SPL.clamp(r0 + dr, 0, m.n - 1);
          n.k = m.keyAt(r1);
        } else n.k = o.k;
      });
      if (dt !== 0 || dr !== 0) drag.moved = true;
    } else if (drag.type === 'resize') {
      var a2 = drag.orig.get(drag.anchor);
      var end = snapBeat(beatAt(p.x), 'ceil'), minLen = gb > 0 ? gb : 0.05;
      var nd = Math.max(minLen, end - a2.t);
      nd = Math.min(nd, Lb - a2.t);
      var dd = nd - a2.d;
      drag.orig.forEach(function (o, n) { n.d = Math.max(0.02, Math.min(Lb - o.t, o.d + dd)); });
      if (dd !== 0) drag.moved = true;
    }
    SPL.ui.changedLive();
    R.redraw();
  }

  function up(e) {
    if (!drag) return;
    var d = drag; drag = null;
    var S = SPL.state;
    if (d.moved) {
      if (d.anchor) S.lastLen = d.anchor.d;
      SPL.edit.commit(model.pat, d.before);
      SPL.ui.changed();
    }
    try { cv.releasePointerCapture(e.pointerId); } catch (err) { /* nada */ }
    R.redraw();
  }

  R.scrollTo = function (beat) {
    var S = SPL.state;
    scroller.scrollLeft = Math.max(0, beat * S.ppb - 40);
  };
  // desplazamiento automático mientras suena (sigue el cursor)
  R.follow = function (beat) {
    var S = SPL.state, x = LABEL_W + beat * S.ppb - scroller.scrollLeft;
    if (x > W - 30 || x < LABEL_W) scroller.scrollLeft = Math.max(0, beat * S.ppb - 20);
  };
})();
