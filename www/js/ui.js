/* SP Live Head — interfaz: abrir/guardar, bancos de pads, patrones, transporte y atajos */
(function () {
  'use strict';
  var SH = window.SH;
  var U = SH.ui = {};
  var S = SH.state = {
    P: null, pat: null, trackIdx: 0, padId: null, padBank: 'A', patBank: 'A',
    grid: '16', tool: 'draw', sel: new Set(), ppb: 72, lastLen: null, lastVel: 100, swing: 50
  };
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  // ---------- abrir ----------
  async function openFile(file) {
    try {
      SH.file = { name: file.name, size: file.size, type: file.type };
      SH.partial = null;
      status('Abriendo «' + file.name + '»…');
      SH.step('Archivo elegido: ' + file.name);
      var buf = await file.arrayBuffer();
      SH.audio.player.stop(true);
      var P = await SH.als.open(buf, file.name);
      SH.partial = { als: P.alsPath, pistas: P.tracks.length, patrones: P.patterns.length, pads: P.pads.length, avisos: P.warnings.length };
      SH.step('Cargando muestras');
      S.P = P; S.sel.clear(); SH.edit.reset(); SH.modified = false;
      await SH.audio.prepareAll(P, function (n, tot) { status('Cargando muestras… ' + n + '/' + tot); });
      var bad = P.pads.filter(function (p) { return p.bufErr; });
      if (bad.length) SH.toast(bad.length + ' muestra(s) no se pudieron cargar (' + bad[0].bufErr + ')', 'warn');
      S.pat = P.patterns[0] || null;
      S.trackIdx = 0;
      S.padBank = (P.pads[0] && P.pads[0].bank) || 'A';
      S.patBank = (S.pat && S.pat.id[0]) || 'A';
      S.padId = null;
      $('welcome').hidden = true; $('editor').hidden = false;
      $('btn-save').disabled = false; $('btn-wav').disabled = false;
      SH.step('Proyecto listo');
      fullRefresh();
      selectPattern(S.pat);
      status('Proyecto abierto: ' + P.patterns.length + ' patrón(es), ' + P.pads.length + ' pad(s), ' + P.tracks.length + ' pista(s).');
      if (P.warnings.length) SH.toast(P.warnings.length + ' aviso(s): pulsa «Avisos» para verlos', 'warn');
    } catch (err) {
      SH.fail(err, 'abrir proyecto');
      status('No se pudo abrir el proyecto.');
    }
  }
  U.openFile = openFile;

  async function saveFile() {
    var P = S.P;
    if (!P) return;
    try {
      SH.audio.player.stop(true);
      status('Guardando…');
      var r = await SH.als.save(P);
      var base = P.name.replace(/\.zip$/i, '').replace(/-editado$/i, '');
      SH.downloadBlob(r.blob, base + '-editado.zip');
      SH.modified = false;
      refreshTitle();
      status('Guardado: ' + r.scenes + ' escena(s), ' + r.notes + ' nota(s)' + (r.fillers ? ' (+ escena de relleno: Live necesita al menos 2)' : '') + '.');
      SH.toast('Proyecto guardado en formato Ableton Live', 'ok');
      fullRefresh();
    } catch (err) {
      SH.fail(err, 'guardar proyecto');
      status('No se pudo guardar.');
    }
  }

  async function exportWav() {
    var P = S.P, pat = S.pat;
    if (!P || !pat) return;
    try {
      status('Renderizando el patrón…');
      var ab = await SH.audio.renderPattern(P, pat, 1, 1.2);
      SH.downloadBlob(SH.audio.encodeWav(ab), pat.id + '-' + SH.fmtBpm(pat.bpm) + 'bpm.wav');
      status('WAV exportado.');
    } catch (err) { SH.fail(err, 'exportar WAV'); }
  }

  function status(t) { $('status').textContent = t; }
  U.status = status;

  function refreshTitle() {
    var P = S.P;
    $('proj-name').textContent = P ? (P.name + (SH.modified ? ' •' : '')) : '';
    document.title = (SH.modified ? '• ' : '') + 'SP Live Head';
    $('btn-undo').disabled = !SH.edit.canUndo();
    $('btn-redo').disabled = !SH.edit.canRedo();
  }

  // ---------- refrescos ----------
  function fullRefresh() {
    renderPadTabs(); renderPadGrid(); renderInspector();
    renderPatTabs(); renderPatGrid(); renderTrackTabs();
    syncTransport(); refreshTitle();
    SH.roll.layout();
  }
  U.changed = function () {            // tras un cambio confirmado
    renderTrackTabs(); renderPatGrid(); renderPadGrid(); syncTransport(); refreshTitle(); SH.roll.layout(); noteInfo();
  };
  U.changedLive = function () { SH.modified = true; refreshTitle(); noteInfo(); };

  function noteInfo() {
    var pat = S.pat;
    if (!pat) return;
    var n = SH.edit.countNotes(pat);
    $('pat-info').textContent = pat.id + ' · ' + n + ' nota(s) · ' + SH.fmtBpm(pat.bpm) + ' BPM · ' + pat.tsNum + '/' + pat.tsDen + ' · ' + (Math.round(SH.edit.bars(pat) * 100) / 100) + ' compás(es)';
  }

  // ---------- pads ----------
  function renderPadTabs() {
    var box = $('pad-tabs'); box.innerHTML = '';
    SH.BANKS.forEach(function (b) {
      var any = S.P && S.P.pads.some(function (p) { return p.bank === b; });
      var t = el('button', 'tab' + (b === S.padBank ? ' on' : '') + (any ? ' has' : ''), b);
      t.onclick = function () { S.padBank = b; renderPadTabs(); renderPadGrid(); };
      box.appendChild(t);
    });
  }
  function modeLetter(p) { return (p.mode === 'loop' ? 'L' : p.mode === 'gate' ? 'G' : 'O') + (p.reverse ? ' R' : ''); }
  function renderPadGrid() {
    var box = $('pad-grid'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    for (var i = 0; i < 16; i++) (function (i) {
      var id = SH.padLabel(S.padBank, i), pad = P.padById[id];
      var t = el('div', 'pad' + (pad ? '' : ' empty') + (S.padId === id ? ' sel' : ''));
      t.appendChild(el('span', 'pn', String(i + 1)));
      if (pad) {
        t.appendChild(el('span', 'pname', pad.name));
        t.appendChild(el('span', 'pm' + (pad.mode === 'loop' ? ' lp' : pad.mode === 'gate' ? ' gt' : ''), modeLetter(pad)));
        if (pad.chromatic) t.appendChild(el('span', 'pc', 'cromático'));
        if (pad.bufErr) t.classList.add('bad');
        if (S.pat && padHasNotes(pad, S.pat)) t.appendChild(el('span', 'pdot'));
        t.onpointerdown = function (e) {
          e.preventDefault();
          selectPad(pad);
          SH.audio.previewStart(pad, 0);
          var stop = function () {
            SH.audio.previewStop(pad);
            window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop);
          };
          window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
        };
      }
      box.appendChild(t);
    })(i);
  }
  function padHasNotes(pad, pat) {
    var P = S.P;
    for (var ti = 0; ti < P.tracks.length; ti++) {
      var T = P.tracks[ti], notes = pat.clips[T.idx] || [];
      if (T.kind === 'chrom') { if (T.padId === pad.id && notes.length) return true; }
      else if (T.bank === pad.bank) {
        var k = SH.als.noteFromPadIndex(pad.index);
        for (var i = 0; i < notes.length; i++) if (notes[i].k === k) return true;
      }
    }
    return false;
  }
  function selectPad(pad) {
    S.padId = pad.id;
    // ir a la pista que contiene el pad
    var P = S.P, idx = -1;
    P.tracks.forEach(function (T) {
      if (idx >= 0) return;
      if (pad.chromatic && T.kind === 'chrom' && T.padId === pad.id) idx = T.idx;
    });
    if (idx < 0) P.tracks.forEach(function (T) { if (idx < 0 && T.kind === 'drum' && T.bank === pad.bank) idx = T.idx; });
    if (idx >= 0 && idx !== S.trackIdx) { S.trackIdx = idx; S.sel.clear(); renderTrackTabs(); SH.roll.layout(); }
    renderPadGrid(); renderInspector(); SH.roll.redraw();
  }
  U.auditionRow = function (m, row) {
    var P = S.P;
    if (m.kind === 'drum') {
      var pad = P.padById[SH.padLabel(m.T.bank || 'A', row)];
      if (pad) { S.padId = pad.id; SH.audio.previewStart(pad, 0); renderPadGrid(); renderInspector(); SH.roll.redraw(); }
    } else {
      SH.audio.previewNote(P, m.T, { k: m.keyAt(row), d: 0.4, v: 110 });
    }
  };

  function renderInspector() {
    var box = $('pad-inspector'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    var pad = S.padId && P.padById[S.padId];
    if (!pad) { box.appendChild(el('p', 'hint', 'Toca un pad para escucharlo y cambiar su disparo.')); return; }
    var h = el('div', 'insp-h');
    h.appendChild(el('b', null, pad.id + ' · ' + pad.name));
    if (pad.sample) {
      var secs = pad.sample.sr ? ((pad.sample.end - pad.sample.start + 1) / pad.sample.sr) : 0;
      h.appendChild(el('small', null, pad.sample.rel.split('/').pop() + ' · ' + secs.toFixed(2) + ' s'));
    }
    box.appendChild(h);
    if (pad.bufErr) box.appendChild(el('p', 'hint err', pad.bufErr));
    var seg = el('div', 'seg');
    [['oneshot', 'ONE SHOT'], ['gate', 'GATE'], ['loop', 'LOOP']].forEach(function (m) {
      var b = el('button', pad.mode === m[0] ? 'on' : '', m[1]);
      b.onclick = function () { pad.mode = m[0]; pad.dirty = true; SH.modified = true; renderInspector(); renderPadGrid(); refreshTitle(); };
      seg.appendChild(b);
    });
    box.appendChild(seg);
    var rv = el('label', 'chk');
    var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = pad.reverse;
    cb.onchange = function () { pad.reverse = cb.checked; pad.dirty = true; SH.modified = true; renderPadGrid(); refreshTitle(); };
    rv.appendChild(cb); rv.appendChild(document.createTextNode(' REVERSE'));
    box.appendChild(rv);
    var tip = pad.mode === 'oneshot' ? 'Suena entera al disparar; el largo de la nota no importa.' :
      pad.mode === 'gate' ? 'Suena mientras dura la nota.' : 'Se repite en bucle mientras dura la nota.';
    if (pad.chromatic && pad.mode === 'oneshot') tip += ' (Cromático: al guardar, las notas se alargan a la duración de la muestra.)';
    box.appendChild(el('p', 'hint', tip));
  }

  // ---------- patrones ----------
  function renderPatTabs() {
    var box = $('pat-tabs'); box.innerHTML = '';
    SH.BANKS.forEach(function (b) {
      var any = S.P && S.P.patterns.some(function (p) { return p.id[0] === b; });
      var t = el('button', 'tab' + (b === S.patBank ? ' on' : '') + (any ? ' has' : ''), b);
      t.onclick = function () { S.patBank = b; renderPatTabs(); renderPatGrid(); };
      box.appendChild(t);
    });
  }
  function renderPatGrid() {
    var box = $('pat-grid'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    for (var i = 0; i < 16; i++) (function (i) {
      var id = SH.padLabel(S.patBank, i), pat = SH.als.patternById(P, id);
      var t = el('button', 'slot' + (pat ? ' used' : '') + (pat && pat === S.pat ? ' sel' : ''));
      t.appendChild(el('span', 'sid', id));
      if (pat) {
        var n = SH.edit.countNotes(pat);
        t.appendChild(el('span', 'sbpm', SH.fmtBpm(pat.bpm)));
        t.appendChild(el('span', 'snt', n ? n + ' ♪' : 'vacío'));
        if (pat.isNew) t.classList.add('fresh');
      } else t.appendChild(el('span', 'snt', '+'));
      t.onclick = function () {
        if (pat) selectPattern(pat);
        else {
          var np = SH.als.newPattern(P, id, S.pat);
          SH.modified = true;
          selectPattern(np);
          SH.toast('Patrón ' + id + ' creado (vacío)', 'ok');
        }
      };
      box.appendChild(t);
    })(i);
  }
  function selectPattern(pat) {
    if (!pat) return;
    var wasPlaying = SH.audio.player.playing;
    S.pat = pat; S.sel.clear(); S.patBank = pat.id[0];
    if (wasPlaying) SH.audio.player.start(S.P, pat);
    renderPatTabs(); renderPatGrid(); renderTrackTabs(); renderPadGrid(); syncTransport(); noteInfo(); refreshTitle();
    SH.roll.layout(); SH.roll.scrollTo(0);
  }
  function nextFree(fromBank) {
    var P = S.P;
    for (var k = 0; k < 10; k++) {
      var b = SH.BANKS[(SH.BANKS.indexOf(fromBank) + k) % 10];
      for (var i = 0; i < 16; i++) { var id = SH.padLabel(b, i); if (!SH.als.patternById(P, id)) return id; }
    }
    return null;
  }

  // ---------- pistas ----------
  function renderTrackTabs() {
    var box = $('track-tabs'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    P.tracks.forEach(function (T) {
      var n = S.pat && S.pat.clips[T.idx] ? S.pat.clips[T.idx].length : 0;
      var b = el('button', 'ttab' + (T.idx === S.trackIdx ? ' on' : ''));
      var dot = el('i', 'dot'); dot.style.background = T.css;
      b.appendChild(dot);
      b.appendChild(document.createTextNode(T.name + ' '));
      b.appendChild(el('small', null, n ? '(' + n + ')' : ''));
      b.onclick = function () { S.trackIdx = T.idx; S.sel.clear(); renderTrackTabs(); SH.roll.layout(); };
      box.appendChild(b);
    });
  }

  // ---------- transporte ----------
  function syncTransport() {
    var pat = S.pat;
    $('btn-play').textContent = SH.audio.player.playing ? '■ Parar' : '▶ Reproducir';
    $('btn-play').classList.toggle('on', SH.audio.player.playing);
    if (!pat) return;
    if (document.activeElement !== $('bpm')) $('bpm').value = SH.fmtBpm(pat.bpm);
    $('ts').value = pat.tsNum + '/' + pat.tsDen;
    if (document.activeElement !== $('bars')) $('bars').value = Math.round(SH.edit.bars(pat) * 100) / 100;
    $('tool-draw').classList.toggle('on', S.tool === 'draw');
    $('tool-erase').classList.toggle('on', S.tool === 'erase');
    noteInfo();
  }
  U.syncZoom = function () { $('zoom').value = Math.round(S.ppb); };

  function togglePlay() {
    var PL = SH.audio.player;
    if (!S.P || !S.pat) return;
    if (PL.playing) PL.stop();
    else { PL.swing = S.swing; PL.swingGrid = swingGrid(); PL.start(S.P, S.pat); loopAnim(); }
    syncTransport();
  }
  function swingGrid() { var g = SH.edit.gridBeats(S.grid); return (g === 0.5 || g === 0.25) ? g : 0.25; }
  function loopAnim() {
    var PL = SH.audio.player;
    if (!PL.playing) { SH.roll.redraw(); return; }
    SH.roll.follow(PL.position());
    SH.roll.redraw();
    requestAnimationFrame(loopAnim);
  }

  function patEdit(fn) {                 // aplica un cambio al patrón actual con deshacer
    var pat = S.pat; if (!pat) return;
    var before = SH.edit.snapshot(pat);
    fn(pat);
    SH.edit.commit(pat, before);
    S.sel.clear();
    if (SH.audio.player.playing && SH.audio.player.pat === pat) SH.audio.player.setBpm(pat.bpm);
    U.changed();
  }

  function undoRedo(isRedo) {
    var pat = isRedo ? SH.edit.redo() : SH.edit.undo();
    if (!pat) return;
    S.sel.clear();
    if (pat !== S.pat) selectPattern(pat);
    U.changed();
  }

  // ---------- arranque de la interfaz ----------
  U.init = function () {
    $('ver').textContent = 'v' + SH.version;
    $('foot-ver').textContent = SH.app + ' v' + SH.version;
    SH.roll.init($('roll-wrap'));
    SH.edit.GRIDS.forEach(function (g) { var o = document.createElement('option'); o.value = g.id; o.textContent = g.label; if (g.id === S.grid) o.selected = true; $('grid').appendChild(o); });

    var fi = $('file');
    $('btn-open').onclick = function () { fi.value = ''; fi.click(); };
    $('btn-open2').onclick = $('btn-open').onclick;
    fi.onchange = function () { if (fi.files[0]) openFile(fi.files[0]); };
    $('btn-save').onclick = saveFile;
    $('btn-wav').onclick = exportWav;
    $('btn-report').onclick = function () { SH.downloadReport(SH.lastError, SH.lastWhere || 'botón del informe'); };
    $('btn-warn').onclick = function () {
      var P = S.P, box = $('warn-box');
      box.hidden = !box.hidden;
      box.innerHTML = '';
      if (!P || !P.warnings.length) box.appendChild(el('p', null, 'Sin avisos.'));
      else P.warnings.forEach(function (w) { box.appendChild(el('p', null, '• ' + w)); });
    };
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) openFile(f);
    });

    $('btn-play').onclick = togglePlay;
    $('btn-undo').onclick = function () { undoRedo(false); };
    $('btn-redo').onclick = function () { undoRedo(true); };
    $('bpm').onchange = function () {
      var v = SH.clamp(parseFloat($('bpm').value) || 120, 20, 300);
      patEdit(function (p) { p.bpm = Math.round(v * 10) / 10; });
    };
    $('ts').onchange = function () {
      var m = $('ts').value.split('/');
      patEdit(function (p) { SH.edit.setTimeSig(p, Number(m[0]), Number(m[1])); });
    };
    $('bars').onchange = function () {
      var v = SH.clamp(Math.round(parseFloat($('bars').value) || 1), 1, 64);
      patEdit(function (p) { SH.edit.setBars(p, v); });
    };
    $('btn-double').onclick = function () { patEdit(function (p) { if (p.beats < 64 * 4) SH.edit.double(p); }); };
    $('grid').onchange = function () {
      S.grid = $('grid').value;
      SH.audio.player.swingGrid = swingGrid();
      $('btn-quant').disabled = (S.grid === 'free');
      SH.roll.redraw();
    };
    $('btn-quant').onclick = function () {
      var g = SH.edit.gridBeats(S.grid), cnt = 0;
      patEdit(function (p) { cnt = SH.edit.quantize(p, g); });
      SH.toast('Cuantizado a ' + $('grid').selectedOptions[0].textContent + ': ' + cnt + ' nota(s) movida(s)', 'ok');
    };
    $('swing').oninput = function () {
      S.swing = Number($('swing').value);
      $('swing-v').textContent = S.swing + '%';
      SH.audio.player.swing = S.swing; SH.audio.player.swingGrid = swingGrid();
    };
    $('btn-swing').onclick = function () {
      if (S.swing <= 50) { SH.toast('Sube el swing por encima de 50 % para aplicarlo', 'warn'); return; }
      var pct = S.swing, g = swingGrid();
      patEdit(function (p) { SH.edit.applySwing(p, g, pct); });
      $('swing').value = 50; $('swing').oninput();
      SH.toast('Swing aplicado a las notas', 'ok');
    };
    $('zoom').oninput = function () { S.ppb = Number($('zoom').value); SH.roll.layout(); };
    $('tool-draw').onclick = function () { S.tool = 'draw'; syncTransport(); };
    $('tool-erase').onclick = function () { S.tool = 'erase'; syncTransport(); };
    $('btn-clear-track').onclick = function () {
      if (!S.pat) return;
      patEdit(function (p) { SH.edit.clearTrack(p, S.trackIdx); });
    };
    $('btn-pat-clear').onclick = function () { if (S.pat) patEdit(function (p) { SH.edit.clearPattern(p); }); };
    $('btn-pat-dup').onclick = function () {
      var P = S.P, pat = S.pat; if (!pat) return;
      var id = nextFree(pat.id[0]);
      if (!id) { SH.toast('No quedan huecos libres', 'warn'); return; }
      var np = SH.als.newPattern(P, id, pat);
      SH.edit.copyInto(pat, np);
      SH.modified = true;
      selectPattern(np);
      SH.toast('Patrón duplicado en ' + id, 'ok');
    };
    $('btn-pat-del').onclick = function () {
      var P = S.P, pat = S.pat; if (!pat) return;
      if (P.patterns.length <= 1) { SH.toast('Debe quedar al menos un patrón', 'warn'); return; }
      if (SH.edit.countNotes(pat) && !confirm('¿Eliminar el patrón ' + pat.id + ' con sus notas?')) return;
      SH.audio.player.stop(true);
      SH.als.deletePattern(P, pat);
      SH.modified = true;
      selectPattern(P.patterns[0]);
    };

    window.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      var mod = e.ctrlKey || e.metaKey, k = e.key;
      if (mod && k.toLowerCase() === 's') { e.preventDefault(); saveFile(); return; }
      if (typing && !(mod && (k.toLowerCase() === 'z' || k.toLowerCase() === 'y'))) { if (k === 'Enter') e.target.blur(); return; }
      if (k === ' ') { e.preventDefault(); togglePlay(); }
      else if (k === 'Delete' || k === 'Backspace') { if (SH.roll.deleteSelected()) e.preventDefault(); }
      else if (mod && k.toLowerCase() === 'z') { e.preventDefault(); undoRedo(e.shiftKey); }
      else if (mod && k.toLowerCase() === 'y') { e.preventDefault(); undoRedo(true); }
      else if (mod && k.toLowerCase() === 'a') { e.preventDefault(); SH.roll.selectAll(); }
      else if (k === 'Escape') { S.sel.clear(); SH.roll.redraw(); }
      else if (!mod && k.toLowerCase() === 'e') { S.tool = S.tool === 'erase' ? 'draw' : 'erase'; syncTransport(); }
    });
    window.addEventListener('beforeunload', function (e) { if (SH.modified) { e.preventDefault(); e.returnValue = ''; } });
    SH.audio.player.onStop = function () { syncTransport(); SH.roll.redraw(); };
    SH.step('Interfaz lista');
  };

  document.addEventListener('DOMContentLoaded', function () { try { U.init(); } catch (e) { SH.fail(e, 'iniciar la interfaz'); } });
})();
