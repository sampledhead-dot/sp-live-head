/* SP Live Head / MPC-Head · screens.js (común) — PANTALLAS de la SP-404MK2 (26.12.77, idea sacada de SP Architect).
 *
 * Cada proyecto de la SP lleva 6 imágenes en PICTURE/: startup_1, startup_2 (animación de arranque) y screen_saver_1…4
 * (salvapantallas). Formato (proyectos del usuario): BMP de 1 bit, 128 × 64, 1086 bytes (cabecera 62 + 1024), filas de abajo
 * arriba, paleta 0 = negro, 1 = blanco (encendido). En la app: P.pictures = { nombre: Uint8Array(8192) } (1 = encendido,
 * filas de arriba abajo). Se leen del proyecto, se editan (dibujar, texto, importar una imagen y recortarla), se guardan en
 * el .splive, en una biblioteca propia y se escriben en el proyecto de la SP (zip, tarjeta, USB). */
(function () {
  'use strict';
  var SC = SPL.screens = {};
  var W = 128, H = 64;
  SC.W = W; SC.H = H;
  SC.NAMES = ['startup_1', 'startup_2', 'screen_saver_1', 'screen_saver_2', 'screen_saver_3', 'screen_saver_4'];
  SC.LABEL = { startup_1: 'Arranque 1', startup_2: 'Arranque 2', screen_saver_1: 'Salvapantallas 1', screen_saver_2: 'Salvapantallas 2', screen_saver_3: 'Salvapantallas 3', screen_saver_4: 'Salvapantallas 4' };

  // ---------- BMP ⇄ píxeles ----------
  SC.decode = function (u8) {
    if (!u8 || u8.length < 62 || u8[0] !== 0x42 || u8[1] !== 0x4D) throw new Error('No es un BMP');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var off = dv.getUint32(10, true), hs = dv.getUint32(14, true), w = dv.getInt32(18, true), h = dv.getInt32(22, true), bpp = dv.getUint16(28, true);
    if (bpp !== 1 || Math.abs(w) !== W || Math.abs(h) !== H) throw new Error('BMP de ' + w + '×' + h + ' y ' + bpp + ' bit (la SP usa 128×64 y 1 bit)');
    var pal = 14 + hs, lum0 = u8[pal] + u8[pal + 1] + u8[pal + 2], lum1 = u8[pal + 4] + u8[pal + 5] + u8[pal + 6];
    var oneIsOn = lum1 >= lum0, stride = 16, px = new Uint8Array(W * H);
    for (var y = 0; y < H; y++) {
      var row = h > 0 ? H - 1 - y : y, base = off + row * stride;
      for (var x = 0; x < W; x++) { var bit = (u8[base + (x >> 3)] >> (7 - (x & 7))) & 1; px[y * W + x] = (bit === 1) === oneIsOn ? 1 : 0; }
    }
    return px;
  };
  SC.encode = function (px) {
    var u8 = new Uint8Array(1086), dv = new DataView(u8.buffer);
    u8[0] = 0x42; u8[1] = 0x4D; dv.setUint32(2, 1086, true); dv.setUint32(10, 62, true);
    dv.setUint32(14, 40, true); dv.setInt32(18, W, true); dv.setInt32(22, H, true); dv.setUint16(26, 1, true); dv.setUint16(28, 1, true);
    u8[58] = 255; u8[59] = 255; u8[60] = 255;                                       // paleta: 0 negro, 1 blanco
    for (var y = 0; y < H; y++) {
      var base = 62 + (H - 1 - y) * 16;
      for (var x = 0; x < W; x++) if (px[y * W + x]) u8[base + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return u8;
  };
  SC.blank = function () { var o = {}; SC.NAMES.forEach(function (n) { o[n] = new Uint8Array(W * H); }); return o; };
  SC.clone = function (set) { var o = {}; SC.NAMES.forEach(function (n) { o[n] = new Uint8Array(set && set[n] ? set[n] : W * H); }); return o; };
  // juego entero en texto (biblioteca y .splive): 6 × 1024 bytes en base64
  SC.pack = function (set) {
    var all = new Uint8Array(6 * 1024);
    SC.NAMES.forEach(function (n, i) { var px = set[n]; for (var k = 0; k < W * H; k++) if (px && px[k]) all[i * 1024 + (k >> 3)] |= 0x80 >> (k & 7); });
    var s = ''; for (var j = 0; j < all.length; j++) s += String.fromCharCode(all[j]); return btoa(s);
  };
  SC.unpack = function (b64) {
    var raw = atob(b64), set = {};
    SC.NAMES.forEach(function (n, i) { var px = new Uint8Array(W * H); for (var k = 0; k < W * H; k++) px[k] = (raw.charCodeAt(i * 1024 + (k >> 3)) >> (7 - (k & 7))) & 1; set[n] = px; });
    return set;
  };
  /* Lee PICTURE/*.bmp de un origen de la SP (sp404.js makeSource: files['picture/startup_1.bmp'].read()) */
  SC.readFromSource = async function (src) {
    var set = null;
    for (var i = 0; i < SC.NAMES.length; i++) {
      var f = src.files['picture/' + SC.NAMES[i] + '.bmp']; if (!f) continue;
      try { var px = SC.decode(await f.read()); set = set || SC.blank(); set[SC.NAMES[i]] = px; } catch (e) { SPL.step('Pantalla ' + SC.NAMES[i] + ' no leída: ' + e.message); }
    }
    return set;
  };
  SC.files = function (set) { return SC.NAMES.map(function (n) { return ['PICTURE/' + n + '.bmp', SC.encode(set[n])]; }); };

  // ---------- dibujo ----------
  SC.draw = function (cv, px, scale, grid) {
    cv.width = W * scale; cv.height = H * scale;
    var c = cv.getContext('2d'), im = c.createImageData(W, H);
    for (var k = 0; k < W * H; k++) { var v = px[k] ? 235 : 12; im.data[k * 4] = px[k] ? 210 : 8; im.data[k * 4 + 1] = v; im.data[k * 4 + 2] = px[k] ? 255 : 16; im.data[k * 4 + 3] = 255; }
    var t = document.createElement('canvas'); t.width = W; t.height = H; t.getContext('2d').putImageData(im, 0, 0);
    c.imageSmoothingEnabled = false; c.drawImage(t, 0, 0, W * scale, H * scale);
    if (grid && scale >= 4) {
      c.strokeStyle = 'rgba(255,255,255,0.07)'; c.lineWidth = 1; c.beginPath();
      for (var x = 0; x <= W; x += 1) { c.moveTo(x * scale + 0.5, 0); c.lineTo(x * scale + 0.5, H * scale); }
      for (var y = 0; y <= H; y += 1) { c.moveTo(0, y * scale + 0.5); c.lineTo(W * scale, y * scale + 0.5); }
      c.stroke();
    }
  };
  /* Texto → píxeles (centrado; tamaño en px; negrita) */
  SC.text = function (px, txt, size, bold, y0) {
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, W, H); c.fillStyle = '#fff';
    c.font = (bold ? 'bold ' : '') + size + 'px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    var lines = String(txt).split('\n'), lh = size * 1.1, yy = (y0 != null ? y0 : H / 2) - (lines.length - 1) * lh / 2;
    lines.forEach(function (l, i) { c.fillText(l, W / 2, yy + i * lh); });
    var d = c.getImageData(0, 0, W, H).data;
    for (var k = 0; k < W * H; k++) if (d[k * 4] > 110) px[k] = 1;
    return px;
  };
  /* Imagen → píxeles: recorte (zoom, desplazamiento en fracción), umbral 0–255, tramado, invertir */
  SC.fromImage = function (img, o) {
    o = o || {};
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    var fit = Math.max(W / iw, H / ih) * (o.zoom || 1), dw = iw * fit, dh = ih * fit;
    var dx = (W - dw) / 2 + (o.ox || 0) * dw, dy = (H - dh) / 2 + (o.oy || 0) * dh;
    c.imageSmoothingEnabled = true; c.drawImage(img, dx, dy, dw, dh);
    var d = c.getImageData(0, 0, W, H).data, g = new Float32Array(W * H), px = new Uint8Array(W * H), th = o.threshold != null ? o.threshold : 128;
    for (var k = 0; k < W * H; k++) g[k] = 0.299 * d[k * 4] + 0.587 * d[k * 4 + 1] + 0.114 * d[k * 4 + 2];
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var i = y * W + x, v = g[i], on = v >= th ? 1 : 0; px[i] = on;
      if (o.dither) {                                                                // Floyd–Steinberg
        var err = v - (on ? 255 : 0);
        if (x + 1 < W) g[i + 1] += err * 7 / 16;
        if (y + 1 < H) { if (x > 0) g[i + W - 1] += err * 3 / 16; g[i + W] += err * 5 / 16; if (x + 1 < W) g[i + W + 1] += err / 16; }
      }
    }
    if (o.invert) for (k = 0; k < W * H; k++) px[k] ^= 1;
    return px;
  };
  /* Tira PNG con las 6 imágenes (×3, con su nombre) */
  SC.png = function (set) {
    var s = 3, pad = 14, cv = document.createElement('canvas'); cv.width = 2 * W * s + 3 * pad; cv.height = 3 * (H * s + pad + 14) + pad;
    var c = cv.getContext('2d'); c.fillStyle = '#222'; c.fillRect(0, 0, cv.width, cv.height); c.fillStyle = '#bbb'; c.font = '12px sans-serif';
    SC.NAMES.forEach(function (n, i) {
      var t = document.createElement('canvas'); SC.draw(t, set[n], s);
      var x = pad + (i % 2) * (W * s + pad), y = pad + Math.floor(i / 2) * (H * s + pad + 14);
      c.fillText(SC.LABEL[n] + ' (' + n + '.bmp)', x, y + 10); c.drawImage(t, x, y + 14);
    });
    return new Promise(function (res) { cv.toBlob(res, 'image/png'); });
  };

  // ---------- biblioteca de juegos de pantallas (localStorage) ----------
  function libKey() { return (SPL.MACHINE && SPL.MACHINE.key || 'splive') + '.screens'; }
  SC.libList = function () { try { return JSON.parse(localStorage.getItem(libKey()) || '[]'); } catch (e) { return []; } };
  SC.libSave = function (name, set) {
    var l = SC.libList().filter(function (x) { return x.name !== name; });
    l.unshift({ name: name, data: SC.pack(set), at: Date.now() });
    try { localStorage.setItem(libKey(), JSON.stringify(l.slice(0, 60))); } catch (e) { throw new Error('No cabe en la biblioteca: ' + e.message); }
  };
  SC.libDel = function (name) { try { localStorage.setItem(libKey(), JSON.stringify(SC.libList().filter(function (x) { return x.name !== name; }))); } catch (e) { } };

  /* Pone un juego en proyectos guardados en «Mis proyectos» (sin abrirlos) */
  SC.applyToSaved = async function (ids, set) {
    var n = 0;
    for (var i = 0; i < ids.length; i++) {
      var rec = await SPL.lib.get(ids[i]); if (!rec || !rec.blob) continue;
      var z = await JSZip.loadAsync(await rec.blob.arrayBuffer());
      if (rec.kind === 'splive') { SC.NAMES.forEach(function (nm) { z.file('pictures/' + nm + '.bmp', SC.encode(set[nm])); }); }
      else if (rec.kind === 'spbackup') {
        var pc = Object.keys(z.files).filter(function (f) { return /(^|\/)PADCONF\.BIN$/i.test(f); })[0]; if (!pc) continue;
        var pre = pc.slice(0, pc.length - 'PADCONF.BIN'.length);
        SC.NAMES.forEach(function (nm) { z.file(pre + 'PICTURE/' + nm + '.bmp', SC.encode(set[nm])); });
      } else continue;
      rec.blob = await z.generateAsync({ type: 'blob', compression: rec.kind === 'splive' ? 'DEFLATE' : 'STORE' }); rec.size = rec.blob.size;
      await SPL.lib.put(rec); n++;
    }
    return n;
  };

  // ---------- ventana «Pantallas de la SP» ----------
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  SC.dialog = function (U) {
    var P = SPL.state.P; if (!P) return;
    var set = SC.clone(P.pictures), cur = 'startup_1', tool = 'pen', undo = [], dirty = false;
    var w = el('div', 'scr'), small = U.isMobile && U.isMobile();
    w.appendChild(el('p', 'note', 'La animación de arranque (2 imágenes) y el salvapantallas (4) de este proyecto: 128 × 64 puntos, blanco y negro. ' +
      (P.pictures ? 'Son las del proyecto.' : 'El proyecto no tenía: si no pones ninguna, la SP usa las suyas.') + ' Se guardan con el proyecto y van a la SP al enviarlo o guardarlo en ella.'));
    var thumbs = el('div', 'scr-thumbs'); w.appendChild(thumbs);
    var big = el('canvas', 'scr-big'); w.appendChild(big);
    var tools = el('div', 'scr-tools'); w.appendChild(tools);
    var tools2 = el('div', 'scr-tools'); w.appendChild(tools2);
    var anim = el('div', 'scr-anim'); w.appendChild(anim);
    var libBox = el('div', 'scr-lib'); w.appendChild(libBox);
    var scale = small ? 2.8 : 4;
    function push() { undo.push(new Uint8Array(set[cur])); if (undo.length > 40) undo.shift(); dirty = true; }
    function redraw() { SC.draw(big, set[cur], scale, true); big.style.width = (W * scale) + 'px'; renderThumbs(); }
    function renderThumbs() {
      thumbs.innerHTML = '';
      SC.NAMES.forEach(function (n) {
        var b = el('button', 'scr-th' + (n === cur ? ' on' : '')), cv = el('canvas'); SC.draw(cv, set[n], 1);
        b.appendChild(cv); b.appendChild(el('span', null, SC.LABEL[n])); b.dataset.n = n;
        b.onclick = function () { cur = n; undo = []; redraw(); }; thumbs.appendChild(b);
      });
    }
    // pintar con el ratón o el dedo
    var drawing = false, val = 1, last = null;
    function at(e) { var r = big.getBoundingClientRect(); return [Math.floor((e.clientX - r.left) / r.width * W), Math.floor((e.clientY - r.top) / r.height * H)]; }
    function plot(x, y) { if (x >= 0 && y >= 0 && x < W && y < H) set[cur][y * W + x] = val; }
    function line(a, b) { var dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]), n = Math.max(dx, dy, 1); for (var i = 0; i <= n; i++) plot(Math.round(a[0] + (b[0] - a[0]) * i / n), Math.round(a[1] + (b[1] - a[1]) * i / n)); }
    big.style.touchAction = 'none';
    big.onpointerdown = function (e) {
      e.preventDefault(); big.setPointerCapture(e.pointerId); push(); drawing = true; var p = at(e);
      val = tool === 'pen' ? 1 : tool === 'erase' ? 0 : (set[cur][p[1] * W + p[0]] ? 0 : 1);
      plot(p[0], p[1]); last = p; SC.draw(big, set[cur], scale, true);
    };
    big.onpointermove = function (e) { if (!drawing) return; var p = at(e); line(last, p); last = p; SC.draw(big, set[cur], scale, true); };
    big.onpointerup = big.onpointercancel = function () { if (drawing) { drawing = false; renderThumbs(); } };
    function btn(box, label, title, fn, cls) { var b = el('button', 'small' + (cls ? ' ' + cls : ''), label); if (title) b.title = title; b.onclick = fn; box.appendChild(b); return b; }
    var bPen = btn(tools, '✏ Lápiz', 'Pinta puntos encendidos', function () { tool = 'pen'; seg(); });
    var bEra = btn(tools, '◻ Goma', 'Apaga puntos', function () { tool = 'erase'; seg(); });
    var bTog = btn(tools, '◐ Alternar', 'Cambia cada punto que tocas', function () { tool = 'toggle'; seg(); });
    function seg() { bPen.classList.toggle('on', tool === 'pen'); bEra.classList.toggle('on', tool === 'erase'); bTog.classList.toggle('on', tool === 'toggle'); }
    btn(tools, '↶ Deshacer', null, function () { if (undo.length) { set[cur] = undo.pop(); redraw(); } });
    btn(tools, '⊘ Borrar', 'Deja la imagen en negro', function () { push(); set[cur].fill(0); redraw(); });
    btn(tools, '⇅ Invertir', null, function () { push(); for (var k = 0; k < W * H; k++) set[cur][k] ^= 1; redraw(); });
    btn(tools, '⇔ Espejo', null, function () { push(); var o = new Uint8Array(set[cur]); for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) set[cur][y * W + x] = o[y * W + W - 1 - x]; redraw(); });
    btn(tools2, 'T Texto…', 'Escribe un texto (puede llevar varias líneas con «/»)', async function () {
      var t = await U.ask('Texto (usa / para otra línea)', ''); if (!t) return;
      push(); set[cur].fill(0); var lines = t.split('/'), size = Math.max(10, Math.min(30, Math.floor(58 / lines.length) - 2));
      SC.text(set[cur], lines.join('\n'), size, true); redraw();
    });
    btn(tools2, '🖼 Importar imagen…', 'Una foto o dibujo: se ajusta a 128 × 64 y se pasa a blanco y negro', function () { importImage(); });
    btn(tools2, '⧉ Copiar en…', 'Copia esta imagen en otra', async function () {
      var t = await U.ask('¿En qué imagen? (1–6: arranque 1–2, salvapantallas 3–6)', ''); var i = Number(t) - 1;
      if (i >= 0 && i < 6 && SC.NAMES[i] !== cur) { set[SC.NAMES[i]] = new Uint8Array(set[cur]); dirty = true; renderThumbs(); SPL.toast('Copiada en ' + SC.LABEL[SC.NAMES[i]], 'ok'); }
    });
    btn(tools2, '⬇ PNG', 'Descarga las 6 imágenes en un PNG', async function () { var b = await SC.png(set); SPL.downloadBlob(b, (M().cleanName ? M().cleanName(P.name) : 'pantallas') + '_pantallas.png'); });
    // animación
    var acv = el('canvas', 'scr-acv'), playing = null, aBtn = el('button', 'small', '▶ Ver animación');
    var aSel = el('select'); [['startup', 'Arranque (1 → 2)'], ['screen_saver', 'Salvapantallas (1 → 4)']].forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; aSel.appendChild(op); });
    var aSp = el('input'); aSp.type = 'range'; aSp.min = '80'; aSp.max = '1000'; aSp.value = '350'; aSp.title = 'Tiempo de cada imagen (la SP usa su propio ritmo)';
    anim.appendChild(aBtn); anim.appendChild(aSel); anim.appendChild(el('span', 'hint', 'ms/imagen')); anim.appendChild(aSp); anim.appendChild(acv);
    SC.draw(acv, set.startup_1, 2);
    function stopAnim() { clearTimeout(playing); playing = null; aBtn.textContent = '▶ Ver animación'; }
    aBtn.onclick = function () {
      if (playing) return stopAnim();
      var fr = SC.NAMES.filter(function (n) { return n.indexOf(aSel.value) === 0; }), i = 0; aBtn.textContent = '■ Parar';
      (function step() { SC.draw(acv, set[fr[i % fr.length]], 2); i++; playing = setTimeout(step, Number(aSp.value)); })();
    };
    // biblioteca
    function renderLib() {
      libBox.innerHTML = ''; libBox.appendChild(el('b', null, 'Biblioteca de pantallas'));
      var rowb = el('div', 'scr-tools');
      btn(rowb, '💾 Guardar este juego…', null, async function () { var n = await U.ask('Nombre del juego de pantallas', P.name || 'Mis pantallas'); if (!n) return; try { SC.libSave(n, set); SPL.toast('Guardado en la biblioteca: «' + n + '»', 'ok'); renderLib(); } catch (e) { SPL.toast(e.message, 'warn'); } });
      btn(rowb, '📚 Aplicar a proyectos guardados…', 'Pone este juego en proyectos de «Mis proyectos» sin abrirlos', function () { applyDialog(); });
      libBox.appendChild(rowb);
      var l = SC.libList(); if (!l.length) { libBox.appendChild(el('p', 'note', 'Todavía no hay juegos guardados.')); return; }
      l.forEach(function (it) {
        var r = el('div', 'scr-libit'), cv = el('canvas'); SC.draw(cv, SC.unpack(it.data).startup_1, 1); r.appendChild(cv); r.appendChild(el('span', null, it.name));
        btn(r, 'Usar', 'Pone este juego en el proyecto', function () { set = SC.unpack(it.data); dirty = true; undo = []; redraw(); });
        var d = btn(r, '✕', 'Quitar de la biblioteca', function () { if (d.dataset.armed) { SC.libDel(it.name); renderLib(); } else { d.dataset.armed = 1; d.textContent = '¿Quitar?'; } });
        libBox.appendChild(r);
      });
    }
    async function applyDialog() {
      var recs = (await SPL.lib.list()).filter(function (r) { return r.kind === 'splive' || r.kind === 'spbackup'; });
      if (!recs.length) { SPL.toast('No hay proyectos guardados en la app.', 'warn'); return; }
      var ov = el('div', 'modal ask'), box = el('div', 'modal-box'); box.appendChild(el('h2', null, 'Aplicar las pantallas a…'));
      var checks = recs.map(function (r) { var l = el('label', 'chk'), c = el('input'); c.type = 'checkbox'; c.value = r.id; l.appendChild(c); l.appendChild(document.createTextNode(' ' + r.name + (r.kind === 'spbackup' ? ' (copia de la SP)' : ''))); box.appendChild(l); return c; });
      var foot = el('div', 'modal-foot'), no = el('button', null, 'Cancelar'), ok = el('button', 'primary', 'Aplicar'); ok.id = 'scr-apply-ok';
      foot.appendChild(no); foot.appendChild(ok); box.appendChild(foot); ov.appendChild(box); document.body.appendChild(ov);
      no.onclick = function () { ov.remove(); };
      ok.onclick = async function () {
        var ids = checks.filter(function (c) { return c.checked; }).map(function (c) { return c.value; }); ov.remove();
        try { var n = await SC.applyToSaved(ids, set); SPL.toast('Pantallas puestas en ' + n + ' proyecto(s) guardado(s)', 'ok'); } catch (e) { SPL.fail(e, 'aplicar pantallas'); }
      };
    }
    function importImage() {
      var inp = el('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = function () {
        var f = inp.files[0]; if (!f) return;
        var img = new Image(); img.onload = function () { cropDialog(img); }; img.onerror = function () { SPL.toast('No se puede leer esa imagen', 'warn'); };
        img.src = URL.createObjectURL(f);
      };
      inp.click();
    }
    function cropDialog(img) {
      var o = { zoom: 1, ox: 0, oy: 0, threshold: 128, dither: false, invert: false };
      var ov = el('div', 'modal ask'), box = el('div', 'modal-box'); box.appendChild(el('h2', null, 'Ajustar la imagen'));
      box.appendChild(el('p', 'note', 'Arrastra para encuadrar; el zoom recorta. Se ve como en la SP.'));
      var pv = el('canvas', 'scr-crop'); pv.style.touchAction = 'none'; box.appendChild(pv);
      function sl(label, min, max, step, key) { var r = el('div', 'row'), i = el('input'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = o[key]; i.oninput = function () { o[key] = Number(i.value); up(); }; r.appendChild(el('label', null, label)); r.appendChild(i); box.appendChild(r); return i; }
      sl('Zoom', 1, 4, 0.05, 'zoom'); sl('Umbral', 10, 245, 1, 'threshold');
      function ck(label, key) { var l = el('label', 'chk'), c = el('input'); c.type = 'checkbox'; c.onchange = function () { o[key] = c.checked; up(); }; l.appendChild(c); l.appendChild(document.createTextNode(' ' + label)); box.appendChild(l); }
      ck('Tramado (grises con puntos)', 'dither'); ck('Invertir', 'invert');
      var px = null; function up() { px = SC.fromImage(img, o); SC.draw(pv, px, small ? 2.5 : 3); }
      var drag = null;
      pv.onpointerdown = function (e) { pv.setPointerCapture(e.pointerId); drag = [e.clientX, e.clientY, o.ox, o.oy]; };
      pv.onpointermove = function (e) { if (!drag) return; var r = pv.getBoundingClientRect(); o.ox = drag[2] + (e.clientX - drag[0]) / r.width / o.zoom; o.oy = drag[3] + (e.clientY - drag[1]) / r.height / o.zoom / 2; up(); };
      pv.onpointerup = function () { drag = null; };
      var foot = el('div', 'modal-foot'), no = el('button', null, 'Cancelar'), ok = el('button', 'primary', 'Usar en ' + SC.LABEL[cur]); ok.id = 'scr-crop-ok';
      foot.appendChild(no); foot.appendChild(ok); box.appendChild(foot); ov.appendChild(box); document.body.appendChild(ov);
      no.onclick = function () { ov.remove(); };
      ok.onclick = function () { push(); set[cur] = px; ov.remove(); redraw(); };
      up();
    }
    function M() { return SPL.model; }
    seg(); redraw(); renderLib();
    var buttons = [{ label: 'Cancelar' }, { label: 'Quitar las pantallas', title: 'La SP usará las suyas', onClick: function () { P.pictures = null; P.picturesEdited = true; SPL.modified = true; stopAnim(); SPL.toast('Sin pantallas propias: la SP usará las suyas', 'ok'); } },
      { label: 'Guardar en el proyecto', cls: 'primary', id: 'scr-ok', onClick: function () { P.pictures = set; P.picturesEdited = true; SPL.modified = true; stopAnim(); SPL.step('Pantallas de la SP editadas'); SPL.toast('Pantallas guardadas en el proyecto' + (SPL.dev && SPL.dev.liveTarget && SPL.dev.liveTarget(P) ? ': van a la SP con «Guardar en la SP» o «Escribir las pantallas en la SP»' : ''), 'ok'); } }];
    if (SPL.dev && SPL.dev.writeScreens && SPL.dev.liveTarget && SPL.dev.liveTarget(P)) buttons.splice(2, 0, { label: '⬆ Escribir en la SP ahora', onClick: function () { P.pictures = set; P.picturesEdited = true; SPL.modified = true; stopAnim(); SPL.dev.writeScreens(P).then(function () { SPL.toast('Pantallas escritas en la SP: se ven al volver a cargar el proyecto en la SP', 'ok'); }, function (e) { SPL.fail(e, 'escribir las pantallas en la SP'); }); } });
    var m = U.modal('Pantallas de la SP-404MK2', w, buttons, 'wide');
    m.onClose(stopAnim);
  };
})();
