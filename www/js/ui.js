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
  // Acepta: un .zip (proyecto de la SP-404MK2 o proyecto de Ableton Live) o una carpeta de proyecto de la SP (lista de archivos)
  async function openFile(arg) {
    try {
      var items = arg && arg.length != null && !arg.name ? Array.prototype.slice.call(arg) : [arg];
      var P;
      SH.partial = null;
      if (items.length === 1 && /\.zip$/i.test(items[0].name || '')) {
        var file = items[0];
        SH.file = { name: file.name, size: file.size, type: file.type };
        status('Abriendo «' + file.name + '»…');
        SH.step('Archivo elegido: ' + file.name);
        var buf = await file.arrayBuffer();
        SH.audio.player.stop(true);
        var zip = await JSZip.loadAsync(buf);
        var src = SH.sp.sourceFromZip(zip);
        if (src) { SH.step('Es un proyecto de la SP-404MK2'); P = await SH.sp.open(src); }
        else { SH.step('Es un proyecto de Ableton Live'); P = await SH.als.open(buf, file.name); }
      } else {
        var total = 0;
        items.forEach(function (f) { total += f.size || 0; });
        var first = (items[0] && (items[0].webkitRelativePath || items[0].name)) || '';
        SH.file = { name: first.split('/')[0] || 'carpeta', size: total, type: 'carpeta (' + items.length + ' archivos)' };
        status('Leyendo la carpeta del proyecto…');
        SH.step('Carpeta elegida: ' + SH.file.name + ' (' + items.length + ' archivos)');
        var src2 = SH.sp.sourceFromFiles(items);
        if (!src2) throw new Error('No encuentro PADCONF.BIN en lo que has elegido: abre la carpeta del proyecto de la SP-404MK2 (la que contiene PADCONF.BIN, PTN y SMPL) o su .zip.');
        SH.audio.player.stop(true);
        P = await SH.sp.open(src2);
      }
      await loadProject(P);
    } catch (err) {
      SH.fail(err, 'abrir proyecto');
      status('No se pudo abrir el proyecto.');
    }
  }

  async function loadProject(P) {
    SH.partial = { als: P.alsPath, pistas: P.tracks.length, patrones: P.patterns.length, pads: P.pads.length, avisos: P.warnings.length, desdeSP: !!P.fromSp };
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
    $('btn-save').disabled = false; $('btn-wav').disabled = false; $('btn-live').disabled = false;
    P.projName = P.projName || P.name.replace(/\.zip$/i, '').replace(/-editado$/i, '').replace(/ Project$/i, '');
    if (P.fromSp) P.name = P.projName;
    SH.step('Proyecto listo');
    fullRefresh();
    selectPattern(S.pat);
    status((P.fromSp ? 'Proyecto de la SP-404MK2 «' + P.fromSp.proyecto + '» abierto (se guarda en formato Ableton): ' : 'Proyecto abierto: ') + P.patterns.length + ' patrón(es), ' + P.pads.length + ' pad(s), ' + P.tracks.length + ' pista(s).');
    if (P.warnings.length) SH.toast(P.warnings.length + ' aviso(s): pulsa «Avisos» para verlos', 'warn');
  }

  // arrastrar una carpeta: se recorren las entradas y se reconstruye la ruta relativa
  function readEntries(entry, prefix, out) {
    return new Promise(function (resolve) {
      if (entry.isFile) {
        entry.file(function (f) {
          out.push({ name: f.name, size: f.size, type: f.type, webkitRelativePath: prefix + f.name, arrayBuffer: function () { return f.arrayBuffer(); } });
          resolve();
        }, function () { resolve(); });
      } else if (entry.isDirectory) {
        var rd = entry.createReader(), acc = [];
        (function next() {
          rd.readEntries(function (list) {
            if (!list.length) { Promise.all(acc.map(function (e) { return readEntries(e, prefix + entry.name + '/', out); })).then(resolve); return; }
            acc = acc.concat(Array.prototype.slice.call(list)); next();
          }, function () { resolve(); });
        })();
      } else resolve();
    });
  }
  async function filesFromDrop(dt) {
    var items = dt.items && dt.items.length ? Array.prototype.slice.call(dt.items) : [];
    var ents = items.map(function (i) { return i.webkitGetAsEntry && i.webkitGetAsEntry(); }).filter(Boolean);
    if (ents.length && ents.some(function (e) { return e.isDirectory; })) {
      var out = [];
      await Promise.all(ents.map(function (e) { return readEntries(e, '', out); }));
      return out;
    }
    return Array.prototype.slice.call(dt.files || []);
  }
  U.openFile = openFile;

  // ---------- ventana modal ----------
  function modal(title, bodyEl, buttons) {
    var m = $('modal');
    $('modal-title').textContent = title;
    var body = $('modal-body'), foot = $('modal-foot');
    body.innerHTML = ''; foot.innerHTML = '';
    body.appendChild(bodyEl);
    function close() { m.hidden = true; body.innerHTML = ''; foot.innerHTML = ''; }
    (buttons || []).forEach(function (b) {
      var bt = el('button', b.cls || '', b.label);
      bt.onclick = function () { var r = b.onClick ? b.onClick(close, bt) : close(); if (r !== false && !b.keep) close(); };
      if (b.id) bt.id = b.id;
      foot.appendChild(bt);
    });
    m.onclick = function (e) { if (e.target === m) close(); };
    m.hidden = false;
    return { close: close };
  }
  U.modal = modal;

  function row(label, input) { var r = el('div', 'row'); if (label) r.appendChild(el('label', null, label)); r.appendChild(input); return r; }
  function fmtSize(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function fmtDate(t) { var d = new Date(t); return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }

  // ---------- exportar a Ableton Live 12 ----------
  async function exportLive() {
    var P = S.P;
    if (!P) return;
    try {
      SH.audio.player.stop(true);
      status('Generando el proyecto de Ableton Live 12…');
      var r = await SH.als.save(P);
      var base = P.name.replace(/\.zip$/i, '').replace(/-editado$/i, '');
      SH.downloadBlob(r.blob, (P.fromSp || P.libId) ? (SH.exp.safeName(P.projName || base) + ' Project.zip') : (base + '-editado.zip'));
      refreshTitle();
      status('Exportado a Ableton Live 12: ' + r.scenes + ' escena(s), ' + r.notes + ' nota(s)' + (r.fillers ? ' (+ escena de relleno: Live necesita al menos 2)' : '') + '.');
      SH.toast('Proyecto exportado a Ableton Live 12 (.zip)', 'ok');
      fullRefresh();
    } catch (err) {
      SH.fail(err, 'exportar a Ableton');
      status('No se pudo exportar.');
    }
  }

  // ---------- guardar dentro de la app ----------
  async function saveInApp(name) {
    var P = S.P;
    if (!P) return false;
    try {
      SH.audio.player.stop(true);
      status('Guardando en la app…');
      var r = await SH.als.save(P);
      var id = P.libId || SH.lib.newId();
      name = (name || P.libName || P.projName || P.name || 'Proyecto').trim() || 'Proyecto';
      await SH.lib.put({ id: id, name: name, savedAt: Date.now(), size: r.blob.size, origin: P.fromSp ? 'SP-404MK2' : (P.origin || 'Ableton Live'),
                         patterns: P.patterns.length, pads: P.pads.length, blob: r.blob });
      P.libId = id; P.libName = name; P.projName = name; P.name = name; P.origin = P.fromSp ? 'SP-404MK2' : (P.origin || 'Ableton Live');
      SH.modified = false;
      refreshTitle(); fullRefresh();
      status('Guardado en la app como «' + name + '» (' + fmtSize(r.blob.size) + ').');
      SH.toast('Guardado en la app: «' + name + '»', 'ok');
      return true;
    } catch (err) {
      SH.fail(err, 'guardar en la app');
      status('No se pudo guardar en la app.');
      return false;
    }
  }

  async function openFromLib(id) {
    try {
      var rec = await SH.lib.get(id);
      if (!rec) throw new Error('Ese proyecto ya no está en la app.');
      SH.file = { name: rec.name, size: rec.size, type: 'biblioteca de la app' };
      SH.partial = null;
      SH.step('Abriendo de la biblioteca: ' + rec.name);
      status('Abriendo «' + rec.name + '»…');
      SH.audio.player.stop(true);
      var P = await SH.als.open(await rec.blob.arrayBuffer(), rec.name + '.zip');
      P.libId = rec.id; P.libName = rec.name; P.projName = rec.name; P.name = rec.name; P.origin = rec.origin;
      await loadProject(P);
    } catch (err) { SH.fail(err, 'abrir de la biblioteca'); status('No se pudo abrir.'); }
  }

  async function libraryDialog() {
    var wrap = el('div');
    var P = S.P;
    var nameIn = el('input'); nameIn.type = 'text'; nameIn.value = P ? (P.libName || P.projName || P.name) : ''; nameIn.placeholder = 'Nombre del proyecto';
    var m;
    if (P) {
      var r1 = row('Guardar el proyecto actual como', nameIn);
      var sv = el('button', 'primary', 'Guardar aquí');
      sv.onclick = async function () { if (await saveInApp(nameIn.value)) { m.close(); } };
      r1.appendChild(sv);
      wrap.appendChild(r1);
    }
    var list = el('div', 'projlist');
    wrap.appendChild(list);
    wrap.appendChild(el('p', 'note', 'Los proyectos se guardan dentro de la app, en este equipo (no se suben a ningún sitio). Para llevarlos a Ableton usa «Exportar a Ableton Live 12».'));
    async function fill() {
      list.innerHTML = '';
      var recs;
      try { recs = await SH.lib.list(); } catch (err) { list.appendChild(el('p', 'note', 'No se puede usar la biblioteca: ' + err.message)); return; }
      if (!recs.length) { list.appendChild(el('p', 'note', 'Todavía no hay proyectos guardados.')); return; }
      recs.forEach(function (rec) {
        var it = el('div', 'projitem'), meta = el('div', 'meta');
        meta.appendChild(el('b', null, rec.name));
        meta.appendChild(el('small', null, fmtDate(rec.savedAt) + ' · ' + rec.patterns + ' patrón(es) · ' + fmtSize(rec.size) + ' · ' + rec.origin));
        it.appendChild(meta);
        var op = el('button', null, 'Abrir'); op.onclick = function () { m.close(); openFromLib(rec.id); };
        var del = el('button', 'danger', 'Borrar'), armed = false;
        del.onclick = async function () {
          if (!armed) { armed = true; del.textContent = '¿Seguro?'; setTimeout(function () { armed = false; del.textContent = 'Borrar'; }, 3000); return; }
          await SH.lib.del(rec.id);
          if (S.P && S.P.libId === rec.id) S.P.libId = null;
          fill();
        };
        it.appendChild(op); it.appendChild(del);
        list.appendChild(it);
      });
    }
    m = modal('Mis proyectos', wrap, [{ label: 'Cerrar' }]);
    fill();
  }

  // ---------- exportar escenas a audio ----------
  function exportAudioDialog() {
    var P = S.P;
    if (!P) return;
    var wrap = el('div'), checks = [];
    wrap.appendChild(el('p', 'note', 'Elige las escenas (patrones) que quieres exportar:'));
    var tools = el('div', 'row');
    var all = el('button', 'small', 'Todas'), none = el('button', 'small', 'Ninguna'), cur = el('button', 'small', 'Solo la actual');
    tools.appendChild(all); tools.appendChild(none); tools.appendChild(cur);
    wrap.appendChild(tools);
    var cl = el('div', 'checklist');
    P.patterns.forEach(function (p) {
      var lab = el('label'), cb = el('input'); cb.type = 'checkbox'; cb.checked = true; cb.value = p.id;
      var bars = p.beats / SH.als.beatsPerBar(p);
      lab.appendChild(cb); lab.appendChild(el('span', null, p.id + ' · ' + SH.fmtBpm(p.bpm) + ' BPM · ' + (Math.round(bars * 10) / 10) + ' comp.'));
      cb.onchange = function () { lab.classList.toggle('on', cb.checked); upd(); };
      lab.classList.toggle('on', cb.checked);
      checks.push({ cb: cb, lab: lab });
      cl.appendChild(lab);
    });
    wrap.appendChild(cl);
    function setAll(f) { checks.forEach(function (c) { c.cb.checked = f(c.cb.value); c.lab.classList.toggle('on', c.cb.checked); }); upd(); }
    all.onclick = function () { setAll(function () { return true; }); };
    none.onclick = function () { setAll(function () { return false; }); };
    cur.onclick = function () { setAll(function (v) { return S.pat && v === S.pat.id; }); };

    var fmtSel = el('select');
    [['wav', 'WAV (16 bit)'], ['mp3', 'MP3']].forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; fmtSel.appendChild(op); });
    var kb = el('select');
    [128, 192, 256, 320].forEach(function (k) { var op = el('option', null, k + ' kbps'); op.value = k; if (k === 192) op.selected = true; kb.appendChild(op); });
    kb.disabled = true;
    fmtSel.onchange = function () { kb.disabled = fmtSel.value !== 'mp3'; };
    var r2 = row('Formato', fmtSel); r2.appendChild(kb); wrap.appendChild(r2);
    var loops = el('input'); loops.type = 'number'; loops.min = 1; loops.max = 16; loops.value = 1; loops.style.width = '70px';
    var tail = el('input'); tail.type = 'number'; tail.min = 0; tail.max = 10; tail.step = 0.5; tail.value = 1.5; tail.style.width = '70px';
    var r3 = row('Repeticiones', loops); r3.appendChild(el('label', null, 'Cola (s)')); r3.appendChild(tail); wrap.appendChild(r3);
    var join = el('input'); join.type = 'checkbox';
    var jl = el('label'); jl.style.cursor = 'pointer'; jl.appendChild(join); jl.appendChild(document.createTextNode(' Unir las escenas elegidas en un solo archivo (si no, un archivo por escena, en un zip)'));
    wrap.appendChild(jl);
    var prog = el('div', 'progress'), bar = el('div'); prog.appendChild(bar); prog.hidden = true; wrap.appendChild(prog);
    wrap.appendChild(el('p', 'note', 'Se renderiza con los mismos pads, modos (ONE SHOT/GATE/LOOP/REVERSE), tempo y swing de la app. MP3: codificador LAME (lamejs, LGPL), lame.sourceforge.net.'));
    var m, go;
    function upd() { if (go) go.disabled = !checks.some(function (c) { return c.cb.checked; }); }
    m = modal('Exportar audio', wrap, [
      { label: 'Cancelar' },
      { label: 'Exportar', cls: 'primary', id: 'btn-do-export', keep: true, onClick: async function (close, bt) {
        var ids = checks.filter(function (c) { return c.cb.checked; }).map(function (c) { return c.cb.value; });
        if (!ids.length) return false;
        bt.disabled = true; prog.hidden = false;
        try {
          SH.audio.player.stop(true);
          SH.step('Exportando audio: ' + ids.join(',') + ' · ' + fmtSel.value);
          var res = await SH.exp.exportScenes(P, {
            ids: ids, format: fmtSel.value, kbps: Number(kb.value), loops: Math.max(1, Math.min(16, Number(loops.value) || 1)),
            tail: Math.max(0, Math.min(10, Number(tail.value) || 0)), join: join.checked,
            onProgress: function (i, n, id) { bar.style.width = Math.round(i / n * 100) + '%'; status('Exportando audio… ' + i + '/' + n + ' (' + id + ')'); }
          });
          if (res.zip) SH.downloadBlob(res.zip, res.zipName); else SH.downloadBlob(res.files[0].blob, res.files[0].name);
          bar.style.width = '100%';
          status('Audio exportado: ' + res.files.length + ' archivo(s).');
          SH.toast('Audio exportado (' + res.files.length + ' archivo' + (res.files.length > 1 ? 's' : '') + ')', 'ok');
          close();
        } catch (err) { SH.fail(err, 'exportar audio'); bt.disabled = false; prog.hidden = true; status('No se pudo exportar el audio.'); }
        return false;
      } }
    ]);
    go = $('btn-do-export');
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

    var fi = $('file'), fd = $('folder');
    $('btn-open').onclick = function () { fi.value = ''; fi.click(); };
    $('btn-open2').onclick = $('btn-open').onclick;
    fi.onchange = function () { if (fi.files[0]) openFile(fi.files[0]); };
    $('btn-folder').onclick = function () { fd.value = ''; fd.click(); };
    $('btn-folder2').onclick = $('btn-folder').onclick;
    fd.onchange = function () { if (fd.files && fd.files.length) openFile(fd.files); };
    $('btn-save').onclick = function () { saveInApp(); };
    $('btn-wav').onclick = exportAudioDialog;
    $('btn-live').onclick = exportLive;
    $('btn-lib').onclick = libraryDialog;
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
      if (!e.dataTransfer) return;
      filesFromDrop(e.dataTransfer).then(function (list) {
        if (list.length === 1) openFile(list[0]); else if (list.length) openFile(list);
      });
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
      if (!$('modal').hidden) { if (k === 'Escape') { $('modal').hidden = true; } return; }
      if (mod && k.toLowerCase() === 's') { e.preventDefault(); if (S.P) saveInApp(); return; }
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
