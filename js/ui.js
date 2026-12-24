/* SP Live Head — interfaz: abrir/guardar, bancos de pads con su editor de muestra, patrones, transporte, SP por USB,
 * MIDI, menú común de Sampled Head (sh-core) y envío/recepción entre apps. */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var U = SPL.ui = {};
  var S = SPL.state = {
    P: null, pat: null, trackIdx: null, padId: null, padBank: 'A', patBank: 'A',
    grid: '16', tool: 'draw', sel: new Set(), ppb: 72, lastLen: null, lastVel: 100, swing: 50, rec: false
  };
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  var SHC = function () { return window.SH && window.SH.core ? window.SH : null; };
  var ME = SPL.MACHINE.me || 'splive', MCH = SPL.MACHINE, FEAT = MCH.feat || {}, EXT = MCH.ext || 'splive';

  function status(t) { $('status').textContent = t; }
  U.status = status;
  function fmtSize(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function fmtDate(t) { var d = new Date(t); return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function confirmDiscard() { return !SPL.modified || confirm('Hay cambios sin guardar en el proyecto abierto. ¿Seguir y perderlos?'); }
  U.confirmDiscard = confirmDiscard;

  // ---------- ventana modal y pregunta (sin prompt(): no funciona en el programa de escritorio) ----------
  function modal(title, bodyEl, buttons, cls) {
    var m = $('modal');
    $('modal-title').textContent = title;
    m.querySelector('.modal-box').className = 'modal-box' + (cls ? ' ' + cls : '');
    var body = $('modal-body'), foot = $('modal-foot');
    body.innerHTML = ''; foot.innerHTML = '';
    body.appendChild(bodyEl);
    var closed = false;
    function close() { if (closed) return; closed = true; m.hidden = true; body.innerHTML = ''; foot.innerHTML = ''; if (onClose) onClose(); }
    var onClose = null;
    (buttons || []).forEach(function (b) {
      var bt = el('button', b.cls || '', b.label);
      bt.onclick = function () { var r = b.onClick ? b.onClick(close, bt) : close(); if (r !== false && !b.keep) close(); };
      if (b.id) bt.id = b.id;
      foot.appendChild(bt);
    });
    m.onclick = function (e) { if (e.target === m) close(); };
    m.hidden = false;
    return { close: close, onClose: function (f) { onClose = f; } };
  }
  U.modal = modal;
  /* Pregunta un texto en una ventana propia encima de la que esté abierta (no la sustituye) */
  U.ask = function (title, def) {
    return new Promise(function (res) {
      var ov = el('div', 'modal ask'), box = el('div', 'modal-box'), inp = el('input'), foot = el('div', 'modal-foot');
      box.appendChild(el('h2', null, title)); inp.type = 'text'; inp.value = def || ''; inp.style.width = '100%'; box.appendChild(inp);
      var no = el('button', null, 'Cancelar'), ok = el('button', 'primary', 'Aceptar'); ok.id = 'ask-ok';
      foot.appendChild(no); foot.appendChild(ok); box.appendChild(foot); ov.appendChild(box); document.body.appendChild(ov);
      function done(v) { ov.remove(); res(v); }
      no.onclick = function () { done(null); }; ok.onclick = function () { done(inp.value.trim()); };
      ov.onclick = function (e) { if (e.target === ov) done(null); };
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') done(inp.value.trim()); else if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
      setTimeout(function () { inp.focus(); inp.select(); }, 30);
    });
  };
  function row(label, input) { var r = el('div', 'row'); if (label) r.appendChild(el('label', null, label)); r.appendChild(input); return r; }

  // ---------- abrir ----------
  async function openFile(arg, skipConfirm) {
    try {
      var items = arg && arg.length != null && !arg.name ? Array.prototype.slice.call(arg) : [arg];
      if (!skipConfirm && !confirmDiscard()) return;
      if (items.length === 1) items[0] = await SPL.tidyFile(items[0]);        // «x.koala (1)» de Android, archivos sin extensión
      var P;
      SPL.partial = null;
      SPL.audio.player.stop(true);
      if (items.length === 1 && SPL.machineIO && SPL.machineIO.single && SPL.machineIO.single.test(items[0].name || '')) {   // MPC: un .xpj suelto
        SPL.file = { name: items[0].name, size: items[0].size, type: items[0].type };
        SPL.step('Archivo elegido: ' + items[0].name);
        P = await SPL.machineIO.fromFiles(items, items[0].name);
      } else if (items.length === 1 && new RegExp('\\.(zip|splive|mpchead|' + EXT + ')$', 'i').test(items[0].name || '')) {
        var file = items[0];
        SPL.file = { name: file.name, size: file.size, type: file.type };
        status('Abriendo «' + file.name + '»…');
        SPL.step('Archivo elegido: ' + file.name);
        var buf = await file.arrayBuffer(), zip = await JSZip.loadAsync(buf);
        if (M.isNativeZip(zip)) { SPL.step('Proyecto de ' + SPL.app); P = await M.fromZip(zip); }
        else {
          P = await SPL.machineIO.fromZip(zip, file.name);
          if (!P) { SPL.step('Proyecto de Ableton Live'); P = await SPL.live.importZip(buf, file.name); }
        }
      } else {
        var total = 0;
        items.forEach(function (f) { total += f.size || 0; });
        var first = (items[0] && (items[0].webkitRelativePath || items[0].name)) || '';
        SPL.file = { name: first.split('/')[0] || 'carpeta', size: total, type: 'carpeta (' + items.length + ' archivos)' };
        status('Leyendo la carpeta del proyecto…');
        SPL.step('Carpeta elegida: ' + SPL.file.name + ' (' + items.length + ' archivos)');
        P = await SPL.machineIO.fromFiles(items, SPL.file.name);
      }
      M.fitMachine(P);      // proyecto de la otra máquina (o de la otra app) → esta: niveles, bancos, tempo, grupos
      await loadProject(P);
    } catch (err) {
      SPL.fail(err, 'abrir proyecto');
      status('No se pudo abrir el proyecto.');
    }
  }
  U.openFile = openFile;

  async function loadProject(P) {
    SPL.partial = { pistas: P.tracks.length, patrones: P.patterns.length, pads: P.pads.length, conMuestra: P.pads.filter(M.hasSound).length, avisos: P.warnings.length, origen: P.origin,
      textoAvisos: P.warnings.slice(0, 12).map(function (w) { return String(w).slice(0, 200); }) };
    SPL.step('Cargando muestras');
    S.P = P; S.sel.clear(); SPL.edit.reset(); SPL.modified = false; S.padMode = 'pads'; S.modeSrc = null; S.chromShift = 0;
    await SPL.audio.prepareAll(P, function (n, tot) { status('Cargando muestras… ' + n + '/' + tot); });
    var bad = P.pads.filter(function (p) { return p.bufErr; });
    if (bad.length) SPL.toast(bad.length + ' muestra(s) no se pudieron cargar (' + bad[0].bufErr + ')', 'warn');
    M.ensureTempo(P);
    M.tracks(P);
    S.pat = P.patterns[0] || null;
    S.trackIdx = P.tracks.length ? P.tracks[0].idx : null;
    S.padBank = (P.pads[0] && P.pads[0].bank) || 'A';
    S.patBank = (S.pat && S.pat.id[0]) || 'A';
    S.padId = P.pads[0] ? P.pads[0].id : null;
    $('welcome').hidden = true; $('editor').hidden = false;
    ['btn-save', 'btn-wav', 'btn-live'].forEach(function (id) { $(id).disabled = false; });
    $('btn-warn').hidden = !P.warnings.length; $('warn-box').hidden = true;
    SPL.step('Proyecto listo');
    fullRefresh();
    selectPattern(S.pat);
    status('«' + P.name + '» abierto (' + (P.origin || 'proyecto') + '): ' + P.patterns.length + ' patrón(es), ' + P.pads.length + ' pad(s), ' + P.tracks.length + ' pista(s).');
    if (P.warnings.length) SPL.toast(P.warnings.length + ' aviso(s): pulsa «Avisos» para verlos', 'warn');
    if (menu) menu.refresh();
  }
  U.loadProject = loadProject;
  U.fullRefresh = function () { fullRefresh(); };

  function newProject() {
    if (!confirmDiscard()) return;
    SPL.file = null;
    loadProject(M.newProject('Proyecto nuevo')).then(function () { SPL.toast('Proyecto nuevo: carga audios en los pads (📂 o arrastrando un archivo encima)', 'ok'); });
  }

  // arrastrar una carpeta: se recorren las entradas y se reconstruye la ruta relativa
  function readEntries(entry, prefix, out) {
    return new Promise(function (resolve) {
      if (entry.isFile) {
        entry.file(function (f) { out.push({ name: f.name, size: f.size, type: f.type, webkitRelativePath: prefix + f.name, arrayBuffer: function () { return f.arrayBuffer(); } }); resolve(); }, function () { resolve(); });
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
    if (ents.length && ents.some(function (e) { return e.isDirectory; })) { var out = []; await Promise.all(ents.map(function (e) { return readEntries(e, '', out); })); return out; }
    return Array.prototype.slice.call(dt.files || []);
  }
  function isAudio(f) { return /\.(wav|wave|aif|aiff|mp3|flac|ogg|m4a|aac|opus)$/i.test(f.name || '') || /^audio\//.test(f.type || ''); }

  // ---------- guardar / biblioteca / archivos ----------
  async function saveInApp(name) {
    var P = S.P; if (!P) return false;
    try {
      SPL.audio.player.stop(true);
      status('Guardando en la app…');
      name = (name || P.libName || P.name || 'Proyecto').trim() || 'Proyecto';
      P.name = name;
      var blob = await M.saveZip(P), id = P.libId || SPL.lib.newId();
      await SPL.lib.put({ id: id, kind: 'splive', name: name, savedAt: Date.now(), size: blob.size, origin: P.origin || '', patterns: P.patterns.length, pads: P.pads.length, blob: blob });
      P.libId = id; P.libName = name;
      SPL.modified = false;
      refreshTitle();
      status('Guardado en la app como «' + name + '» (' + fmtSize(blob.size) + ').');
      SPL.toast('Guardado en la app: «' + name + '»', 'ok');
      return true;
    } catch (err) { SPL.fail(err, 'guardar en la app'); status('No se pudo guardar en la app.'); return false; }
  }
  async function saveFileCopy() {
    var P = S.P; if (!P) return;
    try { var blob = await M.saveZip(P); SPL.downloadBlob(blob, M.cleanName(P.name) + '.' + EXT); SPL.toast('Archivo del proyecto descargado (.' + EXT + ')', 'ok'); }
    catch (err) { SPL.fail(err, 'descargar el proyecto'); }
  }
  async function openFromLib(id) {
    try {
      if (!confirmDiscard()) return;
      var rec = await SPL.lib.get(id);
      if (!rec) throw new Error('Ese proyecto ya no está en la app.');
      SPL.file = { name: rec.name, size: rec.size, type: 'biblioteca de la app' };
      SPL.partial = null;
      SPL.step('Abriendo de la biblioteca: ' + rec.name + ' (' + (rec.kind || 'live') + ')');
      status('Abriendo «' + rec.name + '»…');
      SPL.audio.player.stop(true);
      if (rec.kind === 'spbackup') { await openFile(new File([rec.blob], rec.name.replace(/[^\w\- ]+/g, '_') + '.zip', { type: 'application/zip' }), true); return; }
      var buf = await rec.blob.arrayBuffer(), P;
      if (rec.kind === 'splive') P = await M.fromZip(await JSZip.loadAsync(buf));
      else P = await SPL.live.importZip(buf, rec.name + '.zip');          // guardados con la v1.1 (zip de Live)
      P.libId = rec.id; P.libName = rec.name; P.name = rec.name;
      await loadProject(P);
    } catch (err) { SPL.fail(err, 'abrir de la biblioteca'); status('No se pudo abrir.'); }
  }
  /* ---------- nombre del proyecto ----------
     Un proyecto guardado en la app («Mis proyectos») se renombra sin abrirlo; si es el que está abierto, también cambia aquí. */
  function cleanProjName(s) { return String(s || '').replace(/[\u0000-\u001f\/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64); }
  async function renameLibRecord(id, name) {
    var rec = await SPL.lib.get(id); if (!rec) throw new Error('Ese proyecto ya no está en la app.');
    rec.name = name; await SPL.lib.put(rec);
    if (S.P && S.P.libId === id) { S.P.libName = name; S.P.name = name; refreshTitle(); }
    SPL.step('Proyecto de la app renombrado: ' + name);
  }
  U.renameLibRecord = renameLibRecord;
  /* El proyecto abierto: su nombre en la app, en «Mis proyectos» si está guardado y, si está abierto desde la SP por USB, en la SP */
  function renameProjectDialog() {
    var P = S.P; if (!P) return;
    var w = el('div'), inp = el('input', 'rn-name'); inp.type = 'text'; inp.maxLength = 64; inp.value = P.libName || P.name || '';
    w.appendChild(row('Nombre', inp));
    if (P.libId) w.appendChild(el('p', 'note', 'Está guardado en «Mis proyectos»: allí también cambia el nombre.'));
    var dev = SPL.dev, spN = P.fromDevice && dev.connected() ? P.fromDevice.project : 0, sp = null;
    if (spN) {
      sp = el('input', 'rn-sp'); sp.type = 'checkbox'; sp.checked = true;
      var l = el('label', 'chk'); l.appendChild(sp); l.appendChild(document.createTextNode(' También en la SP-404MK2 (proyecto ' + spN + (dev.st && dev.st.project !== spN - 1 ? '; la SP cambiará a ese proyecto' : '') + '). En la SP: hasta 31 letras sin acentos.'));
      w.appendChild(l);
    }
    modal('Nombre del proyecto', w, [{ label: 'Cancelar' }, { label: 'Cambiar', cls: 'primary', id: 'rn-ok', onClick: function () {
      var nm = cleanProjName(inp.value), toSp = !!(sp && sp.checked); if (!nm) { SPL.toast('Escribe un nombre', 'warn'); return false; }
      doRename(nm, toSp);
    } }]);
    async function doRename(nm, toSp) {
      P.name = nm;
      try {
        if (P.libId) await renameLibRecord(P.libId, nm); else { SPL.modified = true; }
        refreshTitle(); status('Proyecto: «' + nm + '»');
        if (toSp) { var got = await dev.renameProject(spN, nm); SPL.toast('Nombre cambiado (en la SP: «' + got + '»)', 'ok'); }
        else SPL.toast('Nombre cambiado: «' + nm + '»', 'ok');
      } catch (e) { SPL.toast('No se pudo cambiar el nombre: ' + (e.message || e), 'warn'); SPL.step('Renombrar: ' + (e.message || e)); }
      U.lastRename = nm;
    }
    setTimeout(function () { inp.focus(); inp.select(); }, 50);
  }
  U.renameProjectDialog = renameProjectDialog;
  /* Enviar a un hueco de la SP: el proyecto abierto o uno de «Mis proyectos» (abre la ventana de la SP en modo «elegir hueco») */
  function sendToSpSlot(src) {
    if (!SPL.dev.available()) { SPL.toast('Este dispositivo no puede usar el USB: usa la app SampledHead de Android o el programa de Windows/Mac', 'warn'); return; }
    SPL.dev.dialog(U, { send: src });
  }
  function sendOpenToSp() {
    var P = S.P; if (!P) return;
    var nm = P.libName || (P.spInfo && P.spInfo.name) || P.name;
    sendToSpSlot({ kind: 'app', P: P, label: '«' + nm + '»' });
  }
  U.sendToSpSlot = sendToSpSlot; U.sendOpenToSp = sendOpenToSp;
  U.libraryDialog = function () { return libraryDialog(); };
  U.onSpRenamed = function (n, nm) {               // renombrado desde la ventana de la SP: si es el proyecto abierto, también aquí
    var P = S.P; if (!P || !P.fromDevice || P.fromDevice.project !== n || P.libId) return;
    P.name = nm; refreshTitle();
  };

  async function libraryDialog() {
    var wrap = el('div'), P = S.P, m;
    if (P) {
      var nameIn = el('input'); nameIn.type = 'text'; nameIn.value = P.libName || P.name; nameIn.placeholder = 'Nombre del proyecto';
      var r1 = row('Guardar el proyecto actual como', nameIn), sv = el('button', 'primary', 'Guardar aquí');
      sv.onclick = async function () { if (await saveInApp(nameIn.value)) m.close(); };
      r1.appendChild(sv); wrap.appendChild(r1);
    }
    var list = el('div', 'projlist'); wrap.appendChild(list);
    wrap.appendChild(el('p', 'note', 'Los proyectos se guardan dentro de la app, en este equipo. Para pasarlos a otro dispositivo: ☰ → Copia de tus datos, o «Descargar archivo del proyecto (.splive)». Para Ableton: «Exportar a Live 12».'));
    async function fill() {
      list.innerHTML = '';
      var recs;
      try { recs = await SPL.lib.list(); } catch (err) { list.appendChild(el('p', 'note', 'No se puede usar la biblioteca: ' + err.message)); return; }
      if (!recs.length) { list.appendChild(el('p', 'note', 'Todavía no hay proyectos guardados.')); return; }
      recs.forEach(function (rec) {
        var it = el('div', 'projitem'), meta = el('div', 'meta');
        meta.appendChild(el('b', null, rec.name));
        meta.appendChild(el('small', null, rec.kind === 'spbackup' ? fmtDate(rec.savedAt) + ' · copia de seguridad de la SP (zip del proyecto) · ' + fmtSize(rec.size)
          : fmtDate(rec.savedAt) + ' · ' + rec.patterns + ' patrón(es) · ' + fmtSize(rec.size) + (rec.origin ? ' · ' + rec.origin : '')));
        it.appendChild(meta);
        var op = el('button', null, 'Abrir'); op.onclick = function () { m.close(); openFromLib(rec.id); };
        var tosp = el('button', 'lib-sp', '⬆ A la SP'); if (!FEAT.usb) tosp.hidden = true; tosp.title = 'Enviarlo a un hueco de la SP-404MK2 (vacío o sustituyendo uno)';
        tosp.onclick = function () { m.close(); sendToSpSlot({ kind: rec.kind === 'spbackup' ? 'spbackup' : rec.kind === 'splive' ? 'splive' : 'live', rec: rec, label: '«' + rec.name + '»' }); };
        var rn = el('button', 'lib-rn', '✎ Nombre'); rn.title = 'Cambiar el nombre (sin abrirlo)';
        rn.onclick = async function () {
          var nn = cleanProjName(await U.ask('Nuevo nombre del proyecto', rec.name));
          if (!nn || nn === rec.name) return;
          try { await renameLibRecord(rec.id, nn); SPL.toast('Renombrado: «' + nn + '»', 'ok'); if (S.P && S.P.libId === rec.id) nameIn.value = nn; } catch (e) { SPL.toast(e.message || String(e), 'warn'); }
          fill();
        };
        var del = el('button', 'danger', 'Borrar'), armed = false;
        del.onclick = async function () {
          if (!armed) { armed = true; del.textContent = '¿Seguro?'; setTimeout(function () { armed = false; del.textContent = 'Borrar'; }, 3000); return; }
          await SPL.lib.del(rec.id);
          if (S.P && S.P.libId === rec.id) S.P.libId = null;
          fill();
        };
        it.appendChild(op); it.appendChild(tosp); it.appendChild(rn); it.appendChild(del); list.appendChild(it);
      });
    }
    m = modal('Mis proyectos', wrap, [{ label: 'Cerrar' }]);
    fill();
  }

  // ---------- exportar ----------
  // Exportar a Live: antes, los buses de efectos de la SP (pistas de retorno BUS 1 y BUS 2, tipo A o B); se recuerda la elección
  function liveOpts() {
    var o = { buses: true, busType: 'A' };
    try { var s = JSON.parse(localStorage.getItem(SPL.MACHINE.key + '.liveBuses') || 'null'); if (s) { o.buses = !!s.buses; o.busType = s.busType === 'B' ? 'B' : 'A'; } } catch (e) { }
    return o;
  }
  function exportLive() {
    var P = S.P; if (!P) return;
    var o = liveOpts(), w = el('div');
    var cnt = [0, 0, 0]; P.pads.filter(M.hasSound).forEach(function (p) { cnt[M.busOf(p)]++; });
    var lab = el('label', 'chk'), cb = el('input'); cb.type = 'checkbox'; cb.checked = o.buses; cb.id = 'live-buses';
    lab.appendChild(cb); lab.appendChild(el('span', null, ' Buses de efectos de la SP: pistas de retorno «BUS 1» y «BUS 2»'));
    w.appendChild(lab);
    var sel = el('select'); sel.id = 'live-bustype';
    [['A', 'Tipo A: en serie (BUS 1 → BUS 2)'], ['B', 'Tipo B: en paralelo']].forEach(function (q) { var op = el('option', null, q[1]); op.value = q[0]; if (o.busType === q[0]) op.selected = true; sel.appendChild(op); });
    var r2 = el('div', 'row'); r2.appendChild(el('span', null, 'Ruteo de los buses: ')); r2.appendChild(sel); w.appendChild(r2);
    w.appendChild(el('p', 'hint', 'Pads: ' + cnt[1] + ' en BUS 1, ' + cnt[2] + ' en BUS 2 y ' + cnt[0] + ' en DRY (se cambia en el editor del pad, «BUS FX»). ' +
      'Cada banco o canal se separa en una pista por bus («Banco A · BUS 1»…). Como en la SP, las pistas de un bus suenan solo a través de su retorno ' +
      '(envío a 0 dB antes del fader y fader al mínimo): pon tus efectos en BUS 1 y BUS 2; para añadir la señal seca, sube el fader. ' +
      'El tipo A/B y los efectos no van en el proyecto de la SP: elige el tipo que tengas en la SP (SHIFT + PAD 16).'));
    // pistas de BassHead (de Melodee): con el plugin VST3 BassHead y sus ajustes, o solo las notas
    var cbPl = null;
    if (P.plugins && P.plugins.length) {
      var lp = el('label', 'chk'); cbPl = el('input'); cbPl.type = 'checkbox'; cbPl.checked = true; cbPl.id = 'live-plugins';
      lp.appendChild(cbPl); lp.appendChild(el('span', null, ' ' + P.plugins.length + ' pista(s) de BassHead con el plugin BassHead (VST3) y sus ajustes de la MPC'));
      w.appendChild(lp);
      w.appendChild(el('p', 'hint', 'Hace falta tener instalado el VST3 de BassHead (portal de Sampled Head). Sin marcar: la pista lleva solo las notas, para que pongas tú el instrumento.'));
    }
    function upd() { sel.disabled = !cb.checked; }
    cb.onchange = upd; upd();
    modal('Exportar a Ableton Live 12', w, [{ label: 'Cancelar' }, { label: 'Exportar', cls: 'primary', id: 'live-go', onClick: function () {
      var oo = { buses: cb.checked, busType: sel.value, noPlugins: !!(cbPl && !cbPl.checked) };
      try { localStorage.setItem(SPL.MACHINE.key + '.liveBuses', JSON.stringify({ buses: oo.buses, busType: oo.busType })); } catch (e) { }
      doExportLive(oo);
    } }]);
  }
  async function doExportLive(oo) {
    var P = S.P; if (!P) return;
    try {
      SPL.audio.player.stop(true);
      status('Generando el proyecto de Ableton Live 12…');
      var r = await SPL.live.exportZip(P, oo);
      SPL.downloadBlob(r.blob, r.name + ' Project.zip');
      status('Exportado a Ableton Live 12: ' + r.tracks + ' pista(s)' + (r.returns ? ' + BUS 1 y BUS 2 (tipo ' + (oo.busType === 'B' ? 'B' : 'A') + ')' : '') + ', ' + (r.scenes - r.fillers) + ' escena(s), ' + r.notes + ' nota(s)' + (r.fillers ? ' (+ escena de relleno: Live necesita al menos 2)' : '') + '.');
      SPL.toast('Exportado a Ableton Live 12 (.zip)', 'ok');
    } catch (err) { SPL.fail(err, 'exportar a Ableton'); status('No se pudo exportar.'); }
  }
  // ---------- Ableton Move (26.12.98): un set con hasta 4 pistas y 8 patrones ----------
  function exportMove() {
    var P = S.P; if (!P) return; if (!SPL.move || !SPL.move.can()) { SPL.toast('Falta sh-core.js: recarga la app con conexión', 'warn'); return; }
    var sug = SPL.move.suggest(P), all = SPL.move.tracks(P), w = el('div'), tr = [], pt = [];
    if (!all.length) { SPL.toast('No hay ningún pad con sonido', 'warn'); return; }
    function list(title, items, on, label, max, arr) {
      var h = el('p', 'note', title), cl = el('div', 'checklist'); w.appendChild(h); w.appendChild(cl);
      items.forEach(function (x) {
        var lab = el('label'), cb = el('input'); cb.type = 'checkbox'; cb.checked = on(x); lab.classList.toggle('on', cb.checked); lab.appendChild(cb); lab.appendChild(el('span', null, label(x))); cl.appendChild(lab); arr.push({ cb: cb, x: x });
        cb.onchange = function () { if (cb.checked && arr.filter(function (c) { return c.cb.checked; }).length > max) { cb.checked = false; SPL.toast('El Move admite ' + max + ' como máximo: quita uno antes', 'warn'); } lab.classList.toggle('on', cb.checked); upd(); };
      });
      return cl;
    }
    list('Patrones (cada uno, un clip por pista; máximo 8):', P.patterns, function (p) { return sug.pats.indexOf(p) >= 0; }, function (p) { return p.id + ' · ' + SPL.fmtBpm(p.bpm) + ' BPM'; }, 8, pt);
    var tl = list('Pistas (máximo 4):', all, function (T) { return sug.tracks.indexOf(T.key) >= 0; }, function (T) { return T.name + ' · ' + (T.kind === 'chrom' ? 'cromático' : T.pads.length + ' pads') + ' · ' + T.used + ' notas'; }, 4, tr);
    function chk(id, on, txt, hint) { var lab = el('label', 'chk'), cb = el('input'); cb.type = 'checkbox'; cb.id = id; cb.checked = on; lab.appendChild(cb); lab.appendChild(el('span', null, ' ' + txt)); w.appendChild(lab); w.appendChild(el('p', 'hint', hint)); cb.onchange = function () { upd(); }; return cb; }
    var pack = chk('move-pack', sug.pack, 'Juntar los pads que suenan', 'Reúne en pistas de 16 los pads que usan esos patrones, sean del banco que sean, para que quepa todo. Sin marcar, cada banco es una pista y conserva el sitio de sus pads.');
    var dark = chk('move-dark', false, 'Golpes flojos más oscuros', 'Como en una batería de verdad: cuanto más flojo el golpe, menos agudos.');
    var sum = el('p', 'note'); sum.id = 'move-sum'; w.appendChild(sum); var prog = el('div', 'progress'), bar = el('div'); prog.appendChild(bar); prog.hidden = true; w.appendChild(prog);
    function sel(a) { return a.filter(function (c) { return c.cb.checked; }).map(function (c) { return c.x; }); }
    function upd() {
      var pats = sel(pt), n = pack.checked ? SPL.move.packed(P, pats) : sel(tr), b = {}, go = $('move-go'); tl.classList.toggle('off', pack.checked); pats.forEach(function (p) { b[SPL.fmtBpm(p.bpm)] = 1; }); b = Object.keys(b);
      sum.textContent = Math.min(4, n.length) + ' pista(s) y ' + pats.length + ' patrón(es).' + (pack.checked && n.length > 4 ? ' No cabe todo: harían falta ' + n.length + ' pistas.' : '') + (b.length > 1 ? ' El Move lleva un solo tempo: irá al más usado de ' + b.join(', ') + '.' : '');
      if (go) go.disabled = !pats.length || !n.length;
    }
    modal('Exportar a Ableton Move', w, [{ label: 'Cancelar' }, { label: 'Exportar', cls: 'primary', id: 'move-go', keep: true, onClick: async function (close, bt) {
      bt.disabled = true; prog.hidden = false;
      try {
        SPL.audio.player.stop(true); SPL.step('Exportar a Ableton Move');
        var r = await SPL.move.build(P, { pats: sel(pt), tracks: sel(tr).map(function (T) { return T.key; }), pack: pack.checked, dark: dark.checked }, function (i, n, id) { bar.style.width = Math.round(i / n * 100) + '%'; status('Preparando muestras para el Move… ' + i + '/' + n + ' (' + id + ')'); });
        SPL.downloadBlob(r.blob, r.name); close(); if (SH.move.offer) SH.move.offer({ data: r.blob, name: r.name, cols: r.cols });
        status('Exportado a Ableton Move: ' + r.tracks + ' pista(s), ' + r.clips + ' clip(s), ' + r.notes + ' nota(s), ' + Math.round(r.bytes / 104857.6) / 10 + ' MB. Súbelo con Move Manager.' + (r.warn.length ? ' Ojo: ' + r.warn.join('. ') + '.' : ''));
        SPL.toast('Exportado a Ableton Move' + (r.warn.length ? ' (con ' + r.warn.length + ' aviso' + (r.warn.length > 1 ? 's' : '') + ', abajo)' : ''), 'ok');
      } catch (err) { SPL.fail(err, 'exportar a Ableton Move'); bt.disabled = false; prog.hidden = true; status('No se pudo exportar al Move.'); }
      return false;
    } }]);
    upd();
  }
  function exportAudioDialog() {
    var P = S.P; if (!P) return;
    var wrap = el('div'), checks = [];
    wrap.appendChild(el('p', 'note', 'Elige las escenas (patrones) que quieres exportar:'));
    var tools = el('div', 'row');
    var all = el('button', 'small', 'Todas'), none = el('button', 'small', 'Ninguna'), cur = el('button', 'small', 'Solo la actual');
    tools.appendChild(all); tools.appendChild(none); tools.appendChild(cur); wrap.appendChild(tools);
    var cl = el('div', 'checklist');
    P.patterns.forEach(function (p) {
      var lab = el('label'), cb = el('input'); cb.type = 'checkbox'; cb.checked = true; cb.value = p.id;
      var bars = p.beats / M.beatsPerBar(p);
      lab.appendChild(cb); lab.appendChild(el('span', null, p.id + ' · ' + SPL.fmtBpm(p.bpm) + ' BPM · ' + (Math.round(bars * 10) / 10) + ' comp.'));
      cb.onchange = function () { lab.classList.toggle('on', cb.checked); upd(); };
      lab.classList.toggle('on', cb.checked);
      checks.push({ cb: cb, lab: lab }); cl.appendChild(lab);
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
    var jl = el('label', 'chk'); jl.appendChild(join); jl.appendChild(document.createTextNode(' Unir las escenas elegidas en un solo archivo (si no, un archivo por escena, en un zip)'));
    wrap.appendChild(jl);
    var prog = el('div', 'progress'), bar = el('div'); prog.appendChild(bar); prog.hidden = true; wrap.appendChild(prog);
    wrap.appendChild(el('p', 'note', 'Se renderiza con los pads y sus ajustes (inicio/fin, disparo, reverse, nivel, panorama, tono), tempo y swing de la app. MP3: codificador LAME (lamejs, LGPL), lame.sourceforge.net.'));
    var go;
    function upd() { if (go) go.disabled = !checks.some(function (c) { return c.cb.checked; }); }
    modal('Exportar audio', wrap, [
      { label: 'Cancelar' },
      { label: 'Exportar', cls: 'primary', id: 'btn-do-export', keep: true, onClick: async function (close, bt) {
        var ids = checks.filter(function (c) { return c.cb.checked; }).map(function (c) { return c.cb.value; });
        if (!ids.length) return false;
        bt.disabled = true; prog.hidden = false;
        try {
          SPL.audio.player.stop(true);
          SPL.step('Exportando audio: ' + ids.join(',') + ' · ' + fmtSel.value);
          var res = await SPL.exp.exportScenes(P, { ids: ids, format: fmtSel.value, kbps: Number(kb.value), loops: Math.max(1, Math.min(16, Number(loops.value) || 1)),
            tail: Math.max(0, Math.min(10, Number(tail.value) || 0)), join: join.checked,
            onProgress: function (i, n, id) { bar.style.width = Math.round(i / n * 100) + '%'; status('Exportando audio… ' + i + '/' + n + ' (' + id + ')'); } });
          if (res.zip) SPL.downloadBlob(res.zip, res.zipName); else SPL.downloadBlob(res.files[0].blob, res.files[0].name);
          bar.style.width = '100%';
          status('Audio exportado: ' + res.files.length + ' archivo(s).');
          SPL.toast('Audio exportado (' + res.files.length + ' archivo' + (res.files.length > 1 ? 's' : '') + ')', 'ok');
          close();
        } catch (err) { SPL.fail(err, 'exportar audio'); bt.disabled = false; prog.hidden = true; status('No se pudo exportar el audio.'); }
        return false;
      } }
    ]);
    go = $('btn-do-export');
  }

  function refreshTitle() {
    var P = S.P;
    $('proj-name').textContent = P ? (P.name + (SPL.modified ? ' •' : '')) : '';
    $('proj-name').title = P ? 'Tocar para cambiar el nombre' : '';
    document.title = (SPL.modified ? '• ' : '') + SPL.app;
    $('btn-undo').disabled = !SPL.edit.canUndo();
    $('btn-redo').disabled = !SPL.edit.canRedo();
  }
  function fullRefresh() {
    if (U.devChanged) try { U.devChanged.inRefresh = true; U.devChanged(); } catch (e) { } finally { if (U.devChanged) U.devChanged.inRefresh = false; }
    if (S.P) M.tracks(S.P);
    if (S.P && S.trackIdx != null && !M.trackByIdx(S.P, S.trackIdx)) S.trackIdx = S.P.tracks.length ? S.P.tracks[0].idx : null;
    renderPadTabs(); renderPadMode(); renderPadGrid(); renderPadEditor();
    renderPatTabs(); renderPatGrid(); renderTrackTabs();
    syncTransport(); refreshTitle();
    SPL.roll.layout();
  }
  U.changed = function () { renderTrackTabs(); renderPatGrid(); renderPadGrid(); syncTransport(); refreshTitle(); SPL.roll.layout(); noteInfo(); spButton(); };
  U.changedLive = function () { SPL.modified = true; refreshTitle(); noteInfo(); spButton(); };
  /* botón «Guardar en la SP»: con el proyecto abierto desde la SP y la SP conectada; cuenta lo que falta por guardar */
  function spButton() {
    var b = $('btn-pat-sp'); if (!b) return;
    var P = S.P, on = !!(P && P.fromDevice && SPL.dev.connected());
    b.hidden = !on; if (!on) return;
    var pl = SPL.dev.planSave(P), n = pl.write.length + pl.remove.length + Object.keys(pl.tempos).length;
    b.textContent = '⬆ Guardar en la SP' + (n ? ' (' + n + ')' : '');
    b.classList.toggle('primary', n > 0);
  }
  U.spButton = spButton;
  function saveToSpDialog() {
    var P = S.P; if (!P) return;
    if (!P.fromDevice) { SPL.toast('Abre el proyecto desde 🔌 SP-404 USB para poder guardarlo en la SP', 'warn'); return; }
    if (!SPL.dev.connected()) { SPL.toast('Conecta la SP-404MK2 por USB', 'warn'); return; }
    var pl = SPL.dev.planSave(P), w = el('div');
    var nTempo = Object.keys(pl.tempos).length;
    if (!pl.write.length && !pl.remove.length && !nTempo && !pl.pictures) { SPL.toast('No hay patrones cambiados que guardar en la SP', 'ok'); return; }
    var ul = el('ul');
    if (pl.pictures) ul.appendChild(el('li', null, 'Se escriben las pantallas (arranque y salvapantallas)'));
    if (pl.write.length) ul.appendChild(el('li', null, 'Se escriben ' + pl.write.length + ' patrón(es): ' + pl.write.join(', ')));
    if (pl.remove.length) ul.appendChild(el('li', null, 'Se borran ' + pl.remove.length + ' patrón(es): ' + pl.remove.join(', ')));
    if (nTempo) ul.appendChild(el('li', null, 'Tempo de banco: ' + Object.keys(pl.tempos).map(function (b) { return SPL.BANKS[b] + ' ' + SPL.fmtBpm(pl.tempos[b]); }).join(', ')));
    w.appendChild(ul);
    var fastL = el('label', 'chk'), fastC = el('input'); fastC.type = 'checkbox'; fastC.checked = true;
    fastL.appendChild(fastC); fastL.appendChild(document.createTextNode(' Rápido: solo los patrones cambiados, sin borrar el proyecto (como la app de Roland 4.05; nuevo, compruébalo en la SP)'));
    w.appendChild(fastL);
    w.appendChild(el('p', 'note', 'Siempre se hace antes una copia de seguridad (queda en «Mis proyectos» y en la ventana de la SP). En rápido, la app escribe los patrones en el proyecto ' + P.fromDevice.project +
      ' y le dice a la SP que los cargue; si la SP no lo acepta, sigue sola con el método completo. Completo (sin marcar): se BORRA el proyecto de la SP y se vuelve a escribir entero; si algo falla, se vuelve a escribir la copia.'));
    w.appendChild(el('p', 'note', 'No apagues la SP ni quites el cable hasta que termine.'));
    var prog = el('div', 'progress'), bar = el('div'), msg = el('p', 'note'); prog.appendChild(bar); prog.hidden = true; w.appendChild(prog); w.appendChild(msg);
    var m = modal('Guardar patrones en la SP-404MK2', w, [{ label: 'Cancelar' }, { label: '⬆ Guardar en la SP', cls: 'primary', onClick: function (ev) {
      var btns = m.el ? m.el.querySelectorAll('button') : document.querySelectorAll('#modal button');
      Array.prototype.forEach.call(btns, function (b) { b.disabled = true; });
      prog.hidden = false;
      SPL.audio.player.stop(true);
      SPL.dev.saveToSp(P, function (f, t) { bar.style.width = Math.round(f * 100) + '%'; msg.textContent = t; status(t); }, { fast: fastC.checked }).then(function (r) {
        m.close(); spButton();
        var txt = 'Guardado en la SP' + (r.fast ? ' (rápido)' : '') + ': ' + r.plan.write.length + ' patrón(es) escrito(s)' + (r.plan.remove.length ? ', ' + r.plan.remove.length + ' borrado(s)' : '') + '.';
        if (r.fast) txt += ' Compruébalo en la SP; si no se ve el cambio, vuelve a guardar sin «Rápido».';
        if (r.lostExtra) txt += ' Ojo: ' + r.lostExtra + ' evento(s) de Roll no se pudieron conservar (cambió la longitud del patrón).';
        status(txt); SPL.toast(txt, r.lostExtra ? 'warn' : 'ok');
      }).catch(function (e) {
        Array.prototype.forEach.call(btns, function (b) { b.disabled = false; });
        msg.textContent = e.message || String(e); SPL.fail(e, 'guardar patrones en la SP');
      });
      return false;
    } }]);
  }
  function noteInfo() {
    var pat = S.pat; if (!pat) return;
    var n = SPL.edit.countNotes(pat);
    $('pat-info').textContent = pat.id + ' · ' + n + ' nota(s) · ' + SPL.fmtBpm(pat.bpm) + ' BPM · ' + pat.tsNum + '/' + pat.tsDen + ' · ' + (Math.round(SPL.edit.bars(pat) * 100) / 100) + ' compás(es)';
  }

  // ---------- pads ----------
  function renderPadTabs() {
    var box = $('pad-tabs'); box.innerHTML = '';
    SPL.BANKS.forEach(function (b) {
      var any = S.P && S.P.pads.some(function (p) { return p.bank === b; });
      var t = el('button', 'tab' + (b === S.padBank ? ' on' : '') + (any ? ' has' : ''), b);
      if (S.P && S.P.bankLabels && S.P.bankLabels[b]) t.title = S.P.bankLabels[b];
      t.onclick = function () { S.padBank = b; renderPadTabs(); renderPadGrid(); };
      box.appendChild(t);
    });
  }
  function modeLetter(p) { return M.modeLetter(p) + (p.reverse ? ' R' : ''); }
  function renderPadGrid() {
    var box = $('pad-grid'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    for (var q = 0; q < 16; q++) (function (i) {
      var id = SPL.padLabel(S.padBank, i), pad = P.padById[id];
      var t = el('div', 'pad' + (pad ? '' : ' empty') + (S.padId === id ? ' sel' : ''));
      t.dataset.id = id;
      t.appendChild(el('span', 'pn', String(i + 1)));
      if (pad) {
        t.appendChild(el('span', 'pname', pad.name || id));
        t.appendChild(el('span', 'pm' + (pad.loop ? ' lp' : pad.gate ? ' gt' : ''), modeLetter(pad)));
        if (pad.chromatic) t.appendChild(el('span', 'pc', 'cromático'));
        if (pad.bufErr) t.classList.add('bad');
        if (pad.color != null && pad.color >= 0) { t.classList.add('colored'); t.style.setProperty('--pc', M.colorHex(pad.color)); }
        if (S.pat && padHasNotes(pad, S.pat)) t.appendChild(el('span', 'pdot'));
        var bk = SPL.padTools && SPL.padTools.label(pad); if (bk) t.appendChild(el('span', 'pbk', bk));
      }
      var src = S.padMode !== 'pads' ? P.padById[S.modeSrc] : null;
      if (src) {                                  // CHROMATIC o 16 VELOCITY: los 16 pads tocan el pad elegido
        t.innerHTML = ''; t.className = 'pad keytile' + (S.padMode === 'chrom' && keySemis(i) === 0 ? ' base' : '');
        t.appendChild(el('span', 'pn', String(i + 1)));
        if (S.padMode === 'chrom') { var st = keySemis(i); t.appendChild(el('span', 'kbig', (st > 0 ? '+' : '') + st)); t.appendChild(el('span', 'pname', noteName(st))); }
        else { t.appendChild(el('span', 'kbig', String(VEL16[i]))); t.appendChild(el('span', 'pname', 'velocidad')); }
      }
      t.onpointerdown = function (e) {
        e.preventDefault();
        padAction(id, true, null, true, e.timeStamp);
        var stop = function (ev) { padAction(id, false, null, true, ev && ev.timeStamp); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
        window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
        if (!src && pad && M.hasSound(pad)) padDrag(e, id);                 // arrastrar a otro pad = mover o copiar
      };
      t.addEventListener('dragover', function (e) { e.preventDefault(); e.stopPropagation(); t.classList.add('over'); });
      t.addEventListener('dragleave', function () { t.classList.remove('over'); });
      t.addEventListener('drop', function (e) {
        e.preventDefault(); e.stopPropagation(); t.classList.remove('over');
        if (!e.dataTransfer) return;
        filesFromDrop(e.dataTransfer).then(function (list) { var au = list.filter(isAudio); if (au.length) loadManyIntoPads(id, au); });
      });
      box.appendChild(t);
    })(M.padAt(q));
  }
  function padHasNotes(pad, pat) {
    if (pad.chromatic) return !!(pat.clips[pad.id] && pat.clips[pad.id].length);
    var k = M.padNote(pad.index), l = pat.clips[pad.bank] || [];
    for (var i = 0; i < l.length; i++) if (l[i].k === k) return true;
    return false;
  }
  function selectPad(id, noTrack) {
    var P = S.P; S.padId = id;
    var pad = P && P.padById[id];
    if (pad && !noTrack) {
      var key = M.trackKeyForPad(pad);
      if (M.trackByIdx(P, key) && key !== S.trackIdx) { S.trackIdx = key; S.sel.clear(); renderTrackTabs(); SPL.roll.layout(); }
    }
    if (id[0] !== S.padBank) { S.padBank = id[0]; renderPadTabs(); }
    renderPadGrid(); renderPadEditor(); SPL.roll.redraw();
  }
  U.selectPad = selectPad;
  U.auditionRow = function (m, row) {
    var P = S.P;
    if (m.kind === 'drum') {
      var id = SPL.padLabel(m.T.bank || 'A', row), pad = P.padById[id];
      if (pad) { S.padId = id; SPL.audio.previewStart(pad, 0); renderPadGrid(); renderPadEditor(); SPL.roll.redraw(); }
    } else SPL.audio.previewNote(P, m.T, { k: m.keyAt(row), d: 0.4, v: 110 });
  };

  async function loadAudioIntoPad(id, file) {
    var P = S.P; if (!P) return;
    try {
      var had = P.padById[id];
      if (had && M.hasSound(had)) SPL.sampleEd.pushUndo(had);
      status('Cargando «' + file.name + '» en ' + id + '…');
      var pad = await M.loadFileIntoPad(P, id, file);
      await SPL.audio.preparePad(P, pad);
      try { if (SPL.padTools) await SPL.padTools.analyze(P, pad); } catch (e) { SPL.step('Análisis de ' + id + ' no hecho: ' + e.message); }
      SPL.dev.livePad(P, pad, 'data', 'load');
      SPL.sampleEd.resetView(pad);
      SPL.modified = true;
      S.padId = id;
      fullRefresh();
      status('«' + file.name + '» cargado en ' + id + ' (' + (pad.frames / pad.sr).toFixed(2) + ' s).');
      return pad;
    } catch (err) { SPL.fail(err, 'cargar audio en un pad'); }
  }
  U.loadIntoSelectedPad = function (file) { if (!S.P) return; return loadAudioIntoPad(S.padId || SPL.padLabel(S.padBank, 0), file); };
  /* Uno o varios audios (del gestor de archivos, una carpeta o arrastrados): el primero en el pad elegido y los demás en los
     pads siguientes (A16 → B01…), ordenados por nombre. Si alguno de esos pads tiene muestra, se pregunta antes. */
  var natCmp = function (a, b) { return String(a.webkitRelativePath || a.name).localeCompare(String(b.webkitRelativePath || b.name), undefined, { numeric: true, sensitivity: 'base' }); };
  async function loadManyIntoPads(startId, files) {
    var P = S.P; if (!P) return;
    var list = Array.prototype.slice.call(files || []).filter(isAudio).sort(natCmp);
    if (!list.length) { SPL.toast('No hay audios (WAV, AIFF, MP3, FLAC, OGG, M4A)', 'warn'); return; }
    if (list.length === 1) return loadAudioIntoPad(startId, list[0]);
    var b0 = SPL.BANKS.indexOf(startId[0]), i0 = Number(startId.slice(1)) - 1, ids = [];
    for (var k = b0 * 16 + i0; k < SPL.BANKS.length * 16 && ids.length < list.length; k++) ids.push(SPL.padLabel(SPL.BANKS[Math.floor(k / 16)], k % 16));
    var extra = list.length - ids.length;
    var busy = ids.filter(function (id) { return M.hasSound(P.padById[id]); });
    if (busy.length && !confirm(list.length + ' audios irán de ' + ids[0] + ' a ' + ids[ids.length - 1] + '. ' + busy.length + ' de esos pads ya tienen muestra (' + busy.slice(0, 6).join(', ') + (busy.length > 6 ? '…' : '') + ') y se sustituirán. ¿Seguir?')) return;
    var done = 0;
    for (var j = 0; j < ids.length; j++) {
      status('Cargando ' + (j + 1) + '/' + ids.length + ': «' + list[j].name + '» en ' + ids[j] + '…');
      if (await loadAudioIntoPad(ids[j], list[j])) done++;
    }
    S.padId = startId; S.padBank = startId[0]; fullRefresh();
    var msg = done + ' audio(s) cargados de ' + ids[0] + ' a ' + ids[ids.length - 1] + (extra > 0 ? ' (' + extra + ' no caben: ya no quedan pads)' : '');
    status(msg); SPL.toast(msg, extra > 0 ? 'warn' : 'ok');
  }
  U.loadManyIntoPads = loadManyIntoPads;
  function pickAudio(id) {
    var fi = $('audio-file');
    fi.value = ''; fi.onchange = function () { if (fi.files.length) loadManyIntoPads(id, fi.files); };
    fi.click();
  }
  function pickFolder(id) {
    var fi = $('audio-folder');
    fi.value = ''; fi.onchange = function () { if (fi.files.length) loadManyIntoPads(id, fi.files); };
    fi.click();
  }
  var canFolder = function () { return 'webkitdirectory' in document.createElement('input') && !window.SHUsb && !/Android/i.test(navigator.userAgent); };

  function renderPadEditor() {
    var box = $('pad-editor'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    var id = S.padId, pad = id && P.padById[id];
    if (!id) { box.appendChild(el('p', 'hint', 'Toca un pad para escucharlo y editar su muestra.')); return; }
    if (!pad) {
      var w = el('div', 'ed-empty');
      w.appendChild(el('b', null, id + ' · vacío'));
      var b = el('button', 'primary', '📂 Cargar audio'); b.title = 'Uno o varios: los demás van a los pads siguientes'; b.onclick = function () { pickAudio(id); }; w.appendChild(b);
      if (canFolder()) { var fo = el('button', null, '🗂 Cargar carpeta'); fo.title = 'Todos los audios de una carpeta, desde este pad'; fo.onclick = function () { pickFolder(id); }; w.appendChild(fo); }
      if (SPL.dev.connected()) { var fb = el('button', null, '⬇ Traer de la SP'); fb.onclick = function () { fetchFromSp(id); }; w.appendChild(fb); }
      w.appendChild(el('p', 'hint', 'Puedes elegir varios audios a la vez en el gestor de archivos (van a este pad y los siguientes), o arrastrar audios o una carpeta encima del pad.'));
      box.appendChild(w);
      return;
    }
    SPL.sampleEd.render(box, P, pad, {
      changed: function (p, what, op) {
        SPL.modified = true; refreshTitle();
        SPL.dev.livePad(P, p, what, op);
        if (what === 'name' || what === 'data') { M.tracks(P); renderTrackTabs(); }
        renderPadGrid(); SPL.roll.redraw();
      },
      setChromatic: function (p, on) {
        M.setChromatic(P, p, on); SPL.modified = true;
        S.trackIdx = M.trackKeyForPad(p); fullRefresh();
        SPL.toast(on ? p.id + ' se toca cromático: tiene su propia pista (nota 60 = tono original)' : p.id + ' vuelve a su banco', 'ok');
      },
      loadFile: function (p) { pickAudio(p.id); },
      copyMove: function (p) { copyMovePadDialog(p); },
      refreshAll: function () { fullRefresh(); },
      groupSelect: function (p) { return groupSelect(P, p); },
      clearPad: function (p) {
        if (!confirm('¿Vaciar el pad ' + p.id + '? Sus notas se quedan en los patrones.')) return;
        M.clearPad(P, p); SPL.modified = true; fullRefresh();
        SPL.dev.liveClear(P, p.id);
      },
      extra: function (bx, p) {
        var row2 = el('div', 'ed-ops');
        if (SPL.dev.connected()) {
          var sb = el('button', null, '⬆ Enviar a la SP'); sb.title = 'Sustituye el pad ' + p.id + ' del proyecto abierto en la SP por esta muestra y sus ajustes';
          sb.onclick = function () { sendToSp(p); };
          var fb = el('button', null, '⬇ Traer de la SP'); fb.title = 'Trae el pad ' + p.id + ' del proyecto abierto en la SP';
          fb.onclick = function () { fetchFromSp(p.id); };
          row2.appendChild(sb); row2.appendChild(fb);
        }
        if (SHC()) { var ob = el('button', null, '➜ Enviar a otra app'); ob.onclick = function () { sendItems([padItem(p)]); }; row2.appendChild(ob); }
        if (row2.children.length) bx.appendChild(row2);
      }
    });
  }
  /* Copiar o mover un pad (con o sin su secuencia) */
  /* ---- arrastrar un pad a otro (petición del usuario, 26.12.77): con el ratón o el dedo. Si el pad se mueve más de
     ~14 px aparece su ficha bajo el dedo; al soltar encima de otro pad (de la rejilla o del MAPA) se abre «Copiar o mover»
     con ese destino y «Mover» elegido. Quedarse encima de la pestaña de un banco ~0,4 s cambia de banco (para llevarlo a otro). */
  var DRAG = null;
  function padDrag(e, id) {
    var x0 = e.clientX, y0 = e.clientY, pid = e.pointerId, ghost = null, over = null, tabTimer = null, tabB = null;
    function targetAt(x, y) {
      var n = document.elementFromPoint(x, y);
      var tile = n && n.closest && n.closest('.pad[data-id], .map-pad[data-id]');
      var tab = n && n.closest && n.closest('#pad-tabs .tab');
      return { tile: tile, tab: tab };
    }
    function move(ev) {
      if (ev.pointerId !== pid) return;
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 14) return;
        var pad = S.P && S.P.padById[id]; if (!pad) return end();
        ghost = el('div', 'pad-ghost', '⇄ ' + id + ' · ' + (pad.name || ''));
        document.body.appendChild(ghost); DRAG = id; document.body.classList.add('dragging-pad');
        SPL.audio.previewStopAll();
      }
      ghost.style.left = (ev.clientX + 12) + 'px'; ghost.style.top = (ev.clientY + 12) + 'px';
      var t = targetAt(ev.clientX, ev.clientY);
      if (over && over !== t.tile) over.classList.remove('over');
      over = t.tile && t.tile.dataset.id !== id ? t.tile : null; if (over) over.classList.add('over');
      var b = t.tab ? t.tab.textContent.trim() : null;
      if (b !== tabB) { clearTimeout(tabTimer); tabB = b; if (b && b !== S.padBank && SPL.BANKS.indexOf(b) >= 0) tabTimer = setTimeout(function () { S.padBank = b; renderPadTabs(); renderPadGrid(); }, 400); }
    }
    function end(ev) {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      clearTimeout(tabTimer);
      if (!ghost) return;
      ghost.remove(); DRAG = null; document.body.classList.remove('dragging-pad');
      if (over) over.classList.remove('over');
      if (!ev || ev.type === 'pointercancel') return;
      var t = targetAt(ev.clientX, ev.clientY), to = t.tile && t.tile.dataset.id;
      if (to && to !== id && S.P && S.P.padById[id]) { SPL.step('Arrastrar ' + id + ' → ' + to); copyMovePadDialog(S.P.padById[id], 'move', to); }
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }
  U.padDrag = padDrag;
  function copyMovePadDialog(pad, mode0, dest) {
    var P = S.P, w = el('div'), mode = mode0 || 'copy', firstFree = null;
    var seg = el('div', 'seg cm-mode'), bC = el('button', 'small', '⧉ Copiar'), bM = el('button', 'small', '⇄ Mover');
    seg.appendChild(bC); seg.appendChild(bM); w.appendChild(row('Acción', seg));
    var sel = el('select', 'cm-dest');
    SPL.BANKS.forEach(function (b) { for (var i = 0; i < 16; i++) { var id = SPL.padLabel(b, i); if (id === pad.id) continue; var has = P.padById[id] && M.hasSound(P.padById[id]); if (!has && !firstFree) firstFree = id; var o = el('option', null, id + (has ? ' · ' + (P.padById[id].name || 'con muestra') : ' · vacío')); o.value = id; sel.appendChild(o); } });
    if (dest && dest !== pad.id) sel.value = dest; else if (firstFree) sel.value = firstFree;
    w.appendChild(row('Al pad', sel));
    var src = M.padNotes(P, pad.id), nn = src.reduce(function (a, x) { return a + x.notes.length; }, 0);
    var sq = el('input', 'cm-seq'); sq.type = 'checkbox';
    var lq = el('label', 'chk'), lqt = el('span'); lq.appendChild(sq); lq.appendChild(lqt);
    if (nn) w.appendChild(lq);
    var ex = el('input', 'cm-ex'); ex.type = 'checkbox'; ex.checked = true;
    var lx = el('label', 'chk'); lx.appendChild(ex); lx.appendChild(document.createTextNode(' Intercambiar con el pad de destino (si no, se sustituye)'));
    w.appendChild(lx);
    var note = el('p', 'note'); w.appendChild(note);
    var seqSet = { copy: false, move: true };
    sq.onchange = function () { seqSet[mode] = sq.checked; upd(); };
    function upd() {
      bC.classList.toggle('on', mode === 'copy'); bM.classList.toggle('on', mode === 'move');
      var tgt = P.padById[sel.value] && M.hasSound(P.padById[sel.value]);
      sq.checked = seqSet[mode];
      lqt.textContent = (mode === 'copy' ? ' Duplicar también su secuencia' : ' Mover también su secuencia') + ' (' + nn + ' nota' + (nn === 1 ? '' : 's') + ' en ' + src.length + (src.length === 1 ? ' patrón' : ' patrones') + ')';
      lx.style.display = mode === 'move' && tgt ? '' : 'none';
      note.textContent = (mode === 'copy'
        ? 'Se copian la muestra y sus ajustes' + (nn ? (sq.checked ? ', y sus notas se duplican en el pad nuevo.' : '; las notas se quedan solo en ' + pad.id + '.') : '.')
        : 'La muestra y sus ajustes pasan al pad de destino' + (nn ? (sq.checked ? ', con sus notas.' : '; sus notas se quedan en ' + pad.id + ' (sonarán vacías).') : '.'))
        + (tgt && !(mode === 'move' && ex.checked) ? ' El pad ' + sel.value + ' tiene muestra y se sustituirá.' : '')
        + (SPL.dev.liveTarget(P) ? ' También en la SP (los patrones, con «Guardar patrones en la SP»).' : '');
      ok.textContent = mode === 'copy' ? 'Copiar' : 'Mover';
    }
    bC.onclick = function () { mode = 'copy'; upd(); }; bM.onclick = function () { mode = 'move'; upd(); };
    sel.onchange = upd; ex.onchange = upd;
    modal('Copiar o mover ' + pad.id, w, [{ label: 'Cancelar' }, { label: 'Copiar', cls: 'primary', id: 'cm-ok', onClick: function () {
      var to = sel.value, from = pad.id, withSeq = !!(nn && sq.checked);
      if (mode === 'copy') {
        var np = M.copyPad(P, from, to, withSeq); if (!np) return;
        SPL.audio.preparePad(P, np).then(function () { fullRefresh(); });
        SPL.dev.liveDuplicate(P, from, to);
        SPL.toast(from + ' copiado en ' + to + (withSeq ? ' (con su secuencia)' : ''), 'ok');
      } else {
        var exch = !!(ex.checked && P.padById[to] && M.hasSound(P.padById[to]));
        M.movePad(P, from, to, exch, withSeq);
        SPL.dev.liveMove(P, from, to, exch);
        SPL.toast(from + ' → ' + to + (withSeq ? ' (con su secuencia)' : ''), 'ok');
      }
      SPL.modified = true; S.padId = to; S.padBank = to[0]; fullRefresh();
    } }]);
    var ok = $('cm-ok');
    upd();
  }
  U.copyMovePadDialog = copyMovePadDialog;

  /* Canal de Ableton de un pad: '' (sin canal) o un nombre; «Otro…» pregunta el nombre */
  function groupSelect(P, pad, onSet) {
    var sel = el('select', 'grp-sel');
    function fill() {
      sel.innerHTML = '';
      var o0 = el('option', null, 'Sin canal (' + M.bankName(P, pad.bank) + ')'); o0.value = ''; sel.appendChild(o0);
      M.groupNames(P).forEach(function (g) { var o = el('option', null, g); o.value = g; sel.appendChild(o); });
      var oo = el('option', null, 'Otro…'); oo.value = '__other'; sel.appendChild(oo);
      sel.value = pad.group || '';
    }
    fill();
    sel.onchange = async function () {
      var v = sel.value;
      if (v === '__other') { v = M.cleanGroup(await U.ask('Nombre del canal (por ejemplo «Guitarras», «Voces»)', '') || ''); if (!v) { sel.value = pad.group || ''; return; } }
      pad.group = v; fill(); SPL.modified = true; refreshTitle(); if (onSet) onSet(v);
    };
    sel.refill = fill;
    return sel;
  }

  /* Todos los pads: nombre y canal de Ableton; vista previa de las pistas de Live */
  function channelsDialog() {
    var P = S.P; if (!P) return;
    var w = el('div', 'chan-dlg'), pads = P.pads.filter(M.hasSound).slice().sort(function (a, b) { return M.cmpId(a.id, b.id); });
    if (!pads.length) { SPL.toast('No hay pads con muestra', 'warn'); return; }
    w.appendChild(el('p', 'note', 'Agrupa los pads en canales: al exportar a Ableton, cada canal es una pista con sus sonidos y sus notas (por ejemplo Baterías en un Drum Rack, el bajo cromático en su Sampler). Los pads sin canal siguen en una pista por banco.'));
    var bank = el('select', 'chan-bank'), banks = [];
    pads.forEach(function (p) { if (banks.indexOf(p.bank) < 0) banks.push(p.bank); });
    var oa = el('option', null, 'Todos los bancos'); oa.value = ''; bank.appendChild(oa);
    banks.forEach(function (b) { var o = el('option', null, M.bankName(P, b)); o.value = b; bank.appendChild(o); });
    bank.value = banks.indexOf(S.padBank) >= 0 ? S.padBank : '';
    w.appendChild(row('Ver', bank));
    var tbl = el('div', 'chan-list'); w.appendChild(tbl);
    var opts = el('div', 'chan-opts'); w.appendChild(opts);
    var prev = el('div', 'chan-prev'); w.appendChild(prev);
    var sels = [];
    function list() {
      tbl.innerHTML = ''; sels = [];
      pads.filter(function (p) { return !bank.value || p.bank === bank.value; }).forEach(function (p) {
        var r = el('div', 'chan-row');
        r.appendChild(el('b', null, p.id));
        var nm = el('input', 'chan-name'); nm.type = 'text'; nm.maxLength = 23; nm.value = p.name || ''; nm.placeholder = 'Nombre';
        nm.onchange = function () { p.name = nm.value.replace(/[^\x20-\x7eÀ-ſ]/g, '').slice(0, 23); nm.value = p.name; SPL.modified = true; refreshTitle(); SPL.dev.livePad(P, p, 'name'); M.tracks(P); preview(); };
        r.appendChild(nm);
        var gs = groupSelect(P, p, function () { sels.forEach(function (s) { s.refill(); }); preview(); });
        sels.push(gs); r.appendChild(gs);
        if (p.chromatic) r.appendChild(el('small', 'chan-tag', 'cromático'));
        tbl.appendChild(r);
      });
    }
    function preview() {
      opts.innerHTML = '';
      var used = [];
      P.pads.forEach(function (p) { var g = M.cleanGroup(p.group); if (g && M.hasSound(p) && used.indexOf(g) < 0) used.push(g); });
      P.groupOpts = P.groupOpts || {};
      used.forEach(function (g) {
        var n = P.pads.filter(function (p) { return M.hasSound(p) && !p.chromatic && M.cleanGroup(p.group) === g; }).length;
        if (n < 2) return;
        var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!(P.groupOpts[g] && P.groupOpts[g].split);
        var l = el('label', 'chk'); l.appendChild(cb); l.appendChild(document.createTextNode(' «' + g + '»: una pista por pad (cada golpe con su propio clip MIDI)'));
        cb.onchange = function () { P.groupOpts[g] = { split: cb.checked }; SPL.modified = true; preview(); };
        opts.appendChild(l);
      });
      prev.innerHTML = '';
      prev.appendChild(el('b', null, 'Pistas en Ableton:'));
      var ul = el('ul');
      M.liveTracks(P).forEach(function (T) {
        var what = T.kind === 'chrom' ? 'Sampler · ' + T.pads[0].id + ' cromático (nota 60 = tono original)'
          : 'Drum Rack · ' + T.pads.map(function (p) { return p.id + (T.group ? '→' + liveNote(T.noteOf(p)) : ''); }).join(', ');
        ul.appendChild(el('li', null, T.name + ' — ' + what));
      });
      prev.appendChild(ul);
    }
    bank.onchange = list;
    list(); preview();
    modal('Canales y nombres', w, [{ label: 'Hecho', cls: 'primary', onClick: function () { M.tracks(P); fullRefresh(); } }], 'wide');
  }
  U.channelsDialog = channelsDialog;
  function liveNote(n) { return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][n % 12] + (Math.floor(n / 12) - 2); }

  async function sendToSp(pad) {
    if (!confirm('Se sustituirá el pad ' + pad.id + ' del proyecto abierto en la SP-404MK2 por esta muestra y sus ajustes. ¿Seguir?')) return;
    try {
      status('Enviando ' + pad.id + ' a la SP…');
      await SPL.dev.sendPad(pad, null, function (a, b) { status('Enviando ' + pad.id + ' a la SP… ' + Math.round(a / b * 100) + '%'); });
      status('Pad ' + pad.id + ' enviado a la SP.'); SPL.toast('Enviado a la SP: ' + pad.id, 'ok');
    } catch (err) { SPL.fail(err, 'enviar un pad a la SP'); status('No se pudo enviar.'); }
  }
  async function fetchFromSp(id) {
    var P = S.P; if (!P) return;
    try {
      var had = P.padById[id]; if (had && M.hasSound(had)) SPL.sampleEd.pushUndo(had);
      status('Trayendo ' + id + ' de la SP…');
      var pad = await SPL.dev.fetchPad(P, id, function (a, b) { status('Trayendo ' + id + '… ' + Math.round(a / b * 100) + '%'); });
      await SPL.audio.preparePad(P, pad); SPL.sampleEd.resetView(pad);
      SPL.modified = true; S.padId = id; fullRefresh();
      status('Pad ' + id + ' traído de la SP.');
    } catch (err) { SPL.fail(err, 'traer un pad de la SP'); }
  }

  // ---------- patrones ----------
  function renderPatTabs() {
    var box = $('pat-tabs'); box.innerHTML = '';
    SPL.BANKS.forEach(function (b) {
      var any = S.P && S.P.patterns.some(function (p) { return p.id[0] === b; });
      var t = el('button', 'tab' + (b === S.patBank ? ' on' : '') + (any ? ' has' : ''), b);
      if (S.P && S.P.tempo && any && !M.PER_PATTERN) t.title = 'Banco ' + b + ': ' + SPL.fmtBpm(M.tempoOf(S.P, b)) + ' BPM';
      t.onclick = function () { S.patBank = b; renderPatTabs(); renderPatGrid(); tempoLine(); };
      box.appendChild(t);
    });
  }
  function tempoLine() {
    var P = S.P; if (!P || !$('pat-tempo')) return;
    var T = M.ensureTempo(P), pb = SPL.BANKS.indexOf(S.patBank), n = P.patterns.filter(function (p) { return M.bankOf(p.id) === pb; }).length;
    if (M.PER_PATTERN) { $('pat-tempo').textContent = T.sel === 'project' ? 'Tempo del proyecto (Master Tempo): ' + SPL.fmtBpm(T.project) + ' BPM' : 'Cada secuencia tiene su tempo'; return; }
    $('pat-tempo').textContent = T.sel === 'project'
      ? 'Tempo del proyecto: ' + SPL.fmtBpm(T.project) + ' BPM (todos los bancos)'
      : 'Banco ' + S.patBank + ': ' + SPL.fmtBpm(T.banks[pb]) + ' BPM' + (n ? ' · ' + (n === 1 ? 'su patrón' : 'sus ' + n + ' patrones') : '') + ' · cada banco tiene el suyo';
  }
  function renderPatGrid() {
    tempoLine();
    var box = $('pat-grid'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    for (var i = 0; i < 16; i++) (function (i) {
      var id = SPL.padLabel(S.patBank, i), pat = M.patternById(P, id);
      var t = el('button', 'slot' + (pat ? ' used' : '') + (pat && pat === S.pat ? ' sel' : ''));
      t.appendChild(el('span', 'sid', id));
      if (pat) {
        var n = SPL.edit.countNotes(pat);
        t.appendChild(el('span', 'sbpm', SPL.fmtBpm(pat.bpm)));
        t.appendChild(el('span', 'snt', n ? n + ' ♪' : 'vacío'));
        if (pat.isNew) t.classList.add('fresh');
      } else t.appendChild(el('span', 'snt', '+'));
      t.onclick = function () {
        if (pat && pat === S.pat && U.isMobile()) { U.view('roll'); return; }   // móvil: segundo toque = ver sus notas
        if (pat) selectPattern(pat);
        else { var np = M.newPattern(P, id, S.pat); SPL.modified = true; selectPattern(np); SPL.toast('Patrón ' + id + ' creado (vacío)', 'ok'); }
      };
      box.appendChild(t);
    })(i);
  }
  /* Un patrón copiado a otro banco suena al tempo de ese banco (como en la SP). Si el banco no tenía patrones, el banco toma
     el tempo del patrón copiado (así suena igual). Devuelve el texto para el aviso. */
  function tempoForCopy(P, src, dst) {
    var T = M.ensureTempo(P), b = M.bankOf(dst.id);
    if (M.PER_PATTERN) { if (T.sel !== 'project') { T.pats = T.pats || {}; T.pats[dst.id] = src.bpm; dst.bpm = src.bpm; } return ''; }
    if (T.sel === 'project' || Math.abs(M.tempoOf(P, b) - src.bpm) < 0.005) { dst.bpm = M.tempoOf(P, b); return ''; }
    var others = P.patterns.some(function (p) { return p !== dst && M.bankOf(p.id) === b; });
    if (!others) { M.setTempo(P, b, src.bpm); SPL.dev.liveTempo(P, b, src.bpm); return ' (el banco ' + SPL.BANKS[b] + ' pasa a ' + SPL.fmtBpm(src.bpm) + ' BPM)'; }
    dst.bpm = M.tempoOf(P, b);
    return ' — suena al tempo del banco ' + SPL.BANKS[b] + ' (' + SPL.fmtBpm(dst.bpm) + ' BPM), no a ' + SPL.fmtBpm(src.bpm);
  }
  /* Tempo visible: campo (banco o proyecto), TEMPO SEL y línea bajo las pestañas de bancos de patrones */
  function tempoRefresh() {
    var P = S.P; if (!P) return;
    var T = M.ensureTempo(P), b = SPL.BANKS.indexOf(S.pat ? S.pat.id[0] : S.patBank), pb = SPL.BANKS.indexOf(S.patBank);
    if (M.PER_PATTERN) {        // MPC: el tempo es de la secuencia (o el del proyecto con Master Tempo)
      var pid = S.pat ? S.pat.id : null;
      $('bpm-scope').textContent = T.sel === 'project' ? 'proyecto' : (pid || '');
      if (document.activeElement !== $('bpm') || $('bpm').getAttribute('data-bank') !== String(pid)) { $('bpm').value = SPL.fmtBpm(pid ? M.tempoOf(P, pid) : T.project); $('bpm').setAttribute('data-bank', String(pid)); }
      $('tempo-sel').value = T.sel === 'project' ? 'project' : 'bank';
      renderPatTabs(); renderPatGrid(); noteInfo();
      return;
    }
    $('bpm-scope').textContent = T.sel === 'project' ? 'proyecto' : 'banco ' + SPL.BANKS[b];
    if (document.activeElement !== $('bpm') || $('bpm').getAttribute('data-bank') !== String(b)) { $('bpm').value = SPL.fmtBpm(M.tempoOf(P, b)); $('bpm').setAttribute('data-bank', String(b)); }
    $('tempo-sel').value = T.sel;
    renderPatTabs(); renderPatGrid(); noteInfo();
  }
  U.tempoRefresh = tempoRefresh;
  U.selectPattern = function (p) { selectPattern(p); };
  function selectPattern(pat) {
    if (!pat) return;
    var wasPlaying = SPL.audio.player.playing;
    S.pat = pat; S.sel.clear(); S.patBank = pat.id[0];
    if (wasPlaying) SPL.audio.player.start(S.P, pat);
    renderPatTabs(); renderPatGrid(); renderTrackTabs(); renderPadGrid(); syncTransport(); noteInfo(); refreshTitle();
    SPL.roll.layout(); SPL.roll.scrollTo(0);
  }
  function nextFree(fromBank) {
    var P = S.P;
    for (var k = 0; k < SPL.BANKS.length; k++) { var b = SPL.BANKS[(SPL.BANKS.indexOf(fromBank) + k) % SPL.BANKS.length]; for (var i = 0; i < 16; i++) { var id = SPL.padLabel(b, i); if (!M.patternById(P, id)) return id; } }
    return null;
  }

  // ---------- pistas ----------
  function renderTrackTabs() {
    var box = $('track-tabs'); box.innerHTML = '';
    var P = S.P; if (!P) return;
    if (!P.tracks.length) { box.appendChild(el('span', 'hint', 'Sin pistas: carga audio en algún pad.')); return; }
    P.tracks.forEach(function (T) {
      var n = S.pat && S.pat.clips[T.idx] ? S.pat.clips[T.idx].length : 0;
      var b = el('button', 'ttab' + (T.idx === S.trackIdx ? ' on' : ''));
      var dot = el('i', 'dot'); dot.style.background = T.css;
      b.appendChild(dot); b.appendChild(document.createTextNode(T.name + ' ')); b.appendChild(el('small', null, n ? '(' + n + ')' : ''));
      b.onclick = function () { S.trackIdx = T.idx; S.sel.clear(); renderTrackTabs(); SPL.roll.layout(); };
      box.appendChild(b);
    });
  }

  // ---------- transporte ----------
  function syncTransport() {
    var pat = S.pat, PL = SPL.audio.player;
    $('btn-play').textContent = PL.playing ? '■ Parar' : '▶ Reproducir';
    $('btn-play').classList.toggle('on', PL.playing);
    $('btn-rec').classList.toggle('on', S.rec);
    if (!pat) return;
    var fb = M.PER_PATTERN ? pat.id : String(SPL.BANKS.indexOf(pat.id[0]));    // MPC: el campo es de la secuencia
    if (document.activeElement !== $('bpm') || $('bpm').getAttribute('data-bank') !== fb) { $('bpm').value = SPL.fmtBpm(pat.bpm); $('bpm').setAttribute('data-bank', fb); }
    if (S.P && S.P.tempo) { $('bpm-scope').textContent = S.P.tempo.sel === 'project' ? 'proyecto' : M.PER_PATTERN ? pat.id : 'banco ' + pat.id[0]; $('tempo-sel').value = S.P.tempo.sel; }
    var ts = pat.tsNum + '/' + pat.tsDen;
    if (![].some.call($('ts').options, function (o) { return o.value === ts; })) { var o = el('option', null, ts); o.value = ts; $('ts').appendChild(o); }
    $('ts').value = ts;
    if (document.activeElement !== $('bars')) $('bars').value = Math.round(SPL.edit.bars(pat) * 100) / 100;
    $('tool-draw').classList.toggle('on', S.tool === 'draw');
    $('tool-erase').classList.toggle('on', S.tool === 'erase');
    noteInfo();
  }
  U.syncZoom = function () { $('zoom').value = Math.round(S.ppb); };
  function togglePlay(force) {
    var PL = SPL.audio.player;
    if (!S.P || !S.pat) return;
    if (PL.playing && force !== 'start') PL.stop();
    else if (!PL.playing && force !== 'stop') { PL.swing = S.swing; PL.swingGrid = swingGrid(); PL.start(S.P, S.pat); loopAnim(); }
    syncTransport();
  }
  function swingGrid() { var g = SPL.edit.gridBeats(S.grid); return (g === 0.5 || g === 0.25) ? g : 0.25; }
  function loopAnim() {
    var PL = SPL.audio.player;
    if (!PL.playing) { SPL.roll.redraw(); return; }
    SPL.roll.follow(PL.position()); SPL.roll.redraw();
    requestAnimationFrame(loopAnim);
  }
  function patEdit(fn) {
    var pat = S.pat; if (!pat) return;
    var before = SPL.edit.snapshot(pat);
    fn(pat);
    SPL.edit.commit(pat, before);
    S.sel.clear();
    if (SPL.audio.player.playing && SPL.audio.player.pat === pat) SPL.audio.player.setBpm(pat.bpm);
    U.changed();
  }
  function undoRedo(isRedo) {
    var pat = isRedo ? SPL.edit.redo() : SPL.edit.undo();
    if (!pat) return;
    S.sel.clear();
    if (pat !== S.pat) selectPattern(pat);
    U.changed();
  }

  // ---------- MIDI desde la SP ----------
  var recHeld = {};
  /* ---- modos de tocar como en la SP: PADS, CHROMATIC (un pad en escala, el tono original en el pad 5) y 16 VELOCITY ----
     CHROMATIC como la pantalla de la SP (foto del usuario, 04-12-2026): la escala sube desde abajo a la izquierda, fila a fila
     (pads 13–16, 9–12, 5–8, 1–4) y el tono original está en el «pad del 0» (5 por defecto): pad 13 = −8 … pad 5 = 0 … pad 4 = +7.
     Se graba en la pista cromática del pad (en la SP, b3 = 141 + semitonos; ver SPL.sp.B3_ZERO).
     16 VELOCITY como la pantalla de la SP (foto del usuario, 04-12-2026): los 16 valores suben desde abajo a la izquierda, igual que
     CHROMATIC: pads 13–16 = 1, 5, 10, 15 · 9–12 = 20, 25, 30, 40 · 5–8 = 50, 60, 70, 80 · 1–4 = 90, 100, 110, 127. */
  var VEL_UP = [1, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110, 127];
  var VEL16 = []; for (var vi = 0; vi < 16; vi++) VEL16.push(VEL_UP[M.chromPos(vi)]);
  S.padMode = 'pads'; S.modeSrc = null; S.chromShift = 0;
  S.keyPads = (function () { try { return !!localStorage.getItem(SPL.MACHINE.key + '.keyPads'); } catch (e) { return false; } })();
  /* Teclado del ordenador (26.12.77): la rejilla tal como se ve, fila a fila */
  var KEYROWS = ['1234', 'qwer', 'asdf', 'zxcv'], keyDown = {};
  function keyPad(k) { for (var r = 0; r < 4; r++) { var c = KEYROWS[r].indexOf(k); if (c >= 0) return SPL.padLabel(S.padBank, M.padAt(r * 4 + c)); } return null; }
  U.keyPad = keyPad;
  function keySemis(i) { return M.chromKey(i, S.chromZero) + (S.chromShift || 0); }
  S.chromZero = (function () { try { var z = Number(localStorage.getItem(SPL.MACHINE.key + '.chromZero')); return z >= 1 && z <= 16 ? z : 5; } catch (e) { return 5; } })();
  function noteName(st) { var N = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], n = 60 + st; return N[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 2); }
  function renderPadMode() {
    var box = $('pad-mode'); if (!box) return; box.innerHTML = '';
    var P = S.P; if (!P) return;
    var seg = el('div', 'seg');
    [['pads', 'PADS'], ['chrom', 'CHROMATIC'], ['vel', '16 VELOCITY']].forEach(function (m) {
      var b = el('button', S.padMode === m[0] ? 'on' : '', m[1]); b.onclick = function () { setPadMode(m[0]); }; seg.appendChild(b);
    });
    box.appendChild(seg);
    var ex = el('div', 'seg padx');
    var mp = el('button', 'small', '▦ Mapa'); mp.title = 'Todos los bancos a la vez (y lo que ocupa el proyecto)'; mp.onclick = function () { SPL.padTools.mapDialog(U); }; ex.appendChild(mp);
    var kb = el('button', 'small' + (S.keyPads ? ' on' : ''), '⌨ Teclado'); kb.title = 'Tocar los pads con el teclado del ordenador: 1 2 3 4 / Q W E R / A S D F / Z X C V (la fila de arriba = los pads de arriba)';
    kb.onclick = function () { S.keyPads = !S.keyPads; try { localStorage.setItem(SPL.MACHINE.key + '.keyPads', S.keyPads ? '1' : ''); } catch (e) { } renderPadMode(); SPL.toast(S.keyPads ? 'Teclado: 1–4, Q–R, A–F, Z–V tocan los pads' : 'Teclado apagado', 'ok'); };
    if (!U.isMobile()) ex.appendChild(kb);
    box.appendChild(ex);
    var src = P.padById[S.modeSrc];
    if (S.padMode !== 'pads' && src) {
      var info = el('div', 'modeinfo');
      info.appendChild(el('span', null, (S.padMode === 'chrom' ? 'Escala de ' : 'Velocidades de ') + src.id + ' · ' + (src.name || '')));
      if (S.padMode === 'chrom') {
        var mk = function (lab, d, tip) { var b = el('button', 'small', lab); b.title = tip; b.onclick = function () { S.chromShift = SPL.clamp((S.chromShift || 0) + d, -36, 36); renderPadMode(); renderPadGrid(); }; return b; };
        info.appendChild(mk('Oct −', -12, 'Una octava abajo')); info.appendChild(mk('−', -1, 'Un semitono abajo'));
        info.appendChild(el('b', null, (S.chromShift > 0 ? '+' : '') + (S.chromShift || 0)));
        info.appendChild(mk('+', 1, 'Un semitono arriba')); info.appendChild(mk('Oct +', 12, 'Una octava arriba'));
        var zs = el('select', 'chrom-zero'); zs.title = 'El pad que da el tono original (0), como el ajuste de la SP en CHROMATIC MODE';
        for (var z = 1; z <= 16; z++) { var o = el('option', null, '0 en el pad ' + z); o.value = z; zs.appendChild(o); }
        zs.value = String(S.chromZero);
        zs.onchange = function () { S.chromZero = Number(zs.value); try { localStorage.setItem(SPL.MACHINE.key + '.chromZero', String(S.chromZero)); } catch (e) { } renderPadGrid(); };
        info.appendChild(zs);
      }
      box.appendChild(info);
    }
  }
  function setPadMode(m) {
    var P = S.P; if (!P) return;
    if (m !== 'pads') {
      var src = P.padById[S.padMode === 'pads' ? S.padId : S.modeSrc] || P.padById[S.padId];
      if (!src || !M.hasSound(src)) { SPL.toast('Elige primero un pad con muestra (como en la SP)', 'warn'); return; }
      S.modeSrc = src.id;
      if (m === 'chrom' && !src.chromatic) {
        M.setChromatic(P, src, true); M.tracks(P); SPL.modified = true;
        SPL.toast(src.id + ' se toca en cromático: tiene su propia pista de notas (los demás pads del banco siguen igual)', 'ok');
      }
      if (m === 'chrom' && S.padMode !== 'chrom') S.chromShift = 0;
    }
    S.padMode = m;
    renderPadMode(); fullRefresh();
  }
  U.setPadMode = setPadMode;
  function flashTile(id) {
    var tile = document.querySelector('#pad-grid .pad[data-id="' + id + '"]');
    if (tile) { tile.classList.remove('hit'); void tile.offsetWidth; tile.classList.add('hit'); setTimeout(function () { tile.classList.remove('hit'); }, 200); }
  }
  /* Un pad tocado (en pantalla o por MIDI): suena YA y, si se está grabando y el patrón suena, se escribe la nota en el pulso
     que se oía al tocar (PL.heardBeat). La pantalla se actualiza después, sin retrasar el sonido. */
  var recRefresh = null;
  function recRefreshSoon() {                // mientras se graba no se redibuja todo (solo la rejilla); al parar, sí
    if (recRefresh) return;
    recRefresh = setTimeout(function () { recRefresh = null; if (S.rec && SPL.audio.player.playing) recRefreshSoon(); else U.changed(); }, 400);
  }
  function padAction(id, on, vel, screen, evTime) {
    var P = S.P; if (!P) return;
    var src = S.padMode !== 'pads' ? P.padById[S.modeSrc] : null;
    var idx = Number(id.slice(1)) - 1, pad, semis = 0, key, k, v = vel || 100;
    if (src && S.padMode === 'chrom') { pad = src; semis = keySemis(idx); key = src.id; k = 60 + semis; }
    else if (src && S.padMode === 'vel') { pad = src; v = VEL16[idx]; key = src.bank; k = M.padNote(src.index); if (src.chromatic) { key = src.id; k = 60; } }
    else { pad = P.padById[id]; if (pad) { key = M.trackKeyForPad(pad); k = pad.chromatic ? 60 : M.padNote(pad.index); } }
    if (on) {
      if (pad) SPL.audio.previewStart(pad, semis, v);          // primero el sonido
      var PL = SPL.audio.player;
      if (S.rec && PL.playing && pad && S.pat) {
        var heard = PL.heardBeat(evTime), t = heard, g = SPL.edit.gridBeats(S.grid);
        if (SPL.midi.quant && g > 0) t = Math.round(t / g) * g;
        if (t >= S.pat.beats - 1e-6) t = 0;
        var n = { t: t, d: g > 0 ? g : 0.25, v: v, k: k };
        var before = SPL.edit.snapshot(S.pat);
        (S.pat.clips[key] = S.pat.clips[key] || []).push(n);
        SPL.edit.commit(S.pat, before);
        recHeld[id] = { n: n, start: heard };
        SPL.modified = true;
        if (!M.trackByIdx(P, key)) { M.tracks(P); recRefreshSoon(); }
        SPL.roll.redraw(); recRefreshSoon();
      }
      requestAnimationFrame(function () {                       // y luego la pantalla
        if (!src && (screen || SPL.midi.follow) && S.padId !== id) { if (S.rec && PL.playing) { S.padId = id; S.padBank = id[0]; flashTile(id); } else selectPad(id); }
        else flashTile(id);
      });
    } else {
      if (pad) SPL.audio.previewStop(pad);
      var h = recHeld[id]; delete recHeld[id];
      if (h && SPL.audio.player.playing) {
        var len = SPL.audio.player.heardBeat(evTime) - h.start; if (len < 0) len += S.pat.beats;
        h.n.d = Math.max(0.05, Math.min(len, S.pat.beats - h.n.t)); SPL.roll.redraw();
      }
    }
  }
  U.padAction = padAction;
  function onMidiPad(id, on, vel, ts) { return padAction(id, on, vel, false, ts); }
  function onMidiPadOld(id, on, vel) {
    var P = S.P; if (!P) return;
    var pad = P.padById[id];
    if (on) {
      if (pad) SPL.audio.previewStart(pad, 0, vel);
      if (SPL.midi.follow && S.padId !== id) selectPad(id);
      var PL = SPL.audio.player;
      if (S.rec && PL.playing && pad && S.pat) {
        var key = M.trackKeyForPad(pad), t = PL.position(), g = SPL.edit.gridBeats(S.grid);
        if (SPL.midi.quant && g > 0) t = Math.round(t / g) * g;
        if (t >= S.pat.beats - 1e-6) t = 0;
        var n = { t: t, d: g > 0 ? g : 0.25, v: vel || 100, k: pad.chromatic ? 60 : M.padNote(pad.index) };
        var before = SPL.edit.snapshot(S.pat);
        (S.pat.clips[key] = S.pat.clips[key] || []).push(n);
        SPL.edit.commit(S.pat, before);
        recHeld[id] = { n: n, start: PL.position() };
        if (!M.trackByIdx(P, key)) M.tracks(P);
        U.changed();
      }
    } else {
      if (pad) SPL.audio.previewStop(pad);
      var h = recHeld[id]; delete recHeld[id];
      if (h && SPL.audio.player.playing) {
        var len = SPL.audio.player.position() - h.start; if (len < 0) len += S.pat.beats;
        h.n.d = Math.max(0.05, Math.min(len, S.pat.beats - h.n.t)); SPL.roll.redraw();
      }
    }
  }
  /* La SP por USB: el pad que tocas o eliges en la SP se elige en la app (como la app de Roland) */
  function onSpFollow(id, hit) {
    var P = S.P; if (!P) return;
    if (S.padMode !== 'pads') { if (hit) flashTile(id); return; }
    var PL = SPL.audio.player;
    if (U.isMobile() && S.view !== 'pads' && !PL.playing && !S.rec) U.view('pads');
    if (S.padId !== id || id[0] !== S.padBank) selectPad(id);
    if (!hit) return;
    var tile = document.querySelector('#pad-grid .pad[data-id="' + id + '"]');
    if (tile) { tile.classList.remove('hit'); void tile.offsetWidth; tile.classList.add('hit'); setTimeout(function () { tile.classList.remove('hit'); }, 220); }
    var pad = P.padById[id];
    if (pad && SPL.dev.follow.sound) {
      SPL.audio.previewStart(pad, 0, 110);
      if (pad.gate) setTimeout(function () { SPL.audio.previewStop(pad); }, 400);
    }
  }
  U.onSpFollow = onSpFollow;
  /* La SP ha cambiado de proyecto (en la máquina): se abre aquí también, como en la app de Roland */
  var projTimer = null;
  function onSpProject(n) { clearTimeout(projTimer); projTimer = setTimeout(function () { openSpProject(n); }, 1000); }
  async function openSpProject(n) {
    if (S.P && S.P.fromDevice && S.P.fromDevice.project === n) return;
    if (SPL.modified && !confirm('La SP ha cambiado al proyecto ' + n + '. ¿Abrirlo también en la app? Los cambios sin guardar del proyecto abierto se perderán.')) return;
    try {
      status('La SP ha cambiado al proyecto ' + n + ': abriéndolo…');
      SPL.audio.player.stop(true);
      var P = await SPL.dev.openProject(n, function (f, t) { status('Proyecto ' + n + ' de la SP: ' + (t || '') + ' ' + Math.round((f || 0) * 100) + '%'); });
      await loadProject(P);
      if (U.isMobile()) U.view('pads');
      SPL.toast('Proyecto ' + n + ' de la SP abierto', 'ok');
    } catch (e) { if (e.cancelled) return; SPL.fail(e, 'abrir el proyecto de la SP'); }
  }
  U.openSpProject = openSpProject;

  function midiDialog() {
    var w = el('div'), MI = SPL.midi, sel = el('select'), last = el('p', 'note', 'Toca un pad de la ' + MCH.name + '…');
    w.appendChild(el('p', null, 'Conecta la ' + MCH.name + ' por USB (o con cable MIDI) y elige su entrada. Tocar un pad de la máquina suena el mismo pad de la app y lo elige en pantalla; con ● Grabar y la reproducción en marcha se escriben las notas en el patrón.' + (MCH.midiNote ? ' ' + MCH.midiNote : '')));
    w.appendChild(row('Entrada MIDI', sel));
    function chk(label, on, fn) { var l = el('label', 'chk'), c = el('input'); c.type = 'checkbox'; c.checked = on; c.onchange = function () { fn(c.checked); }; l.appendChild(c); l.appendChild(document.createTextNode(' ' + label)); return l; }
    w.appendChild(chk('Cuantizar lo grabado a la rejilla', MI.quant, function (v) { MI.quant = v; }));
    w.appendChild(chk('Elegir en pantalla el pad que se toca', MI.follow, function (v) { MI.follow = v; }));
    var nm = el('select');
    if (MCH.id === 'sp') [['auto', 'Automático'], ['B', 'B · notas 12–91, canales 1–2'], ['A', 'A · un canal por banco, notas 36–51']].forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; if (MI.noteMode === o[0]) op.selected = true; nm.appendChild(op); });
    nm.onchange = function () { MI.setNoteMode(nm.value); };
    if (MCH.id === 'sp') w.appendChild(row('Notas de la SP', nm));
    var mon = el('pre', 'midimon', '');
    w.appendChild(el('p', 'hint', 'Monitor: lo último que llega de la SP (para ver qué manda cada pad).'));
    w.appendChild(mon);
    w.appendChild(last);
    if (MCH.id === 'sp') w.appendChild(el('p', 'note', 'Play/Stop de la SP llegan si tiene activado «MIDI Sync Out». En la app de Android la vista web no trae MIDI: allí usa 🔌 SP-404 USB, que también sigue los pads que tocas en la SP.'));
    function fill() {
      sel.innerHTML = '';
      var ins = MI.inputs();
      if (!ins.length) { var o = el('option', null, 'No hay entradas MIDI'); o.value = ''; sel.appendChild(o); }
      ins.forEach(function (i) { var o = el('option', null, i.name); o.value = i.id; if (MI.input && MI.input.id === i.id) o.selected = true; sel.appendChild(o); });
      $('btn-midi').classList.toggle('on', !!MI.input);
    }
    sel.onchange = function () { MI.select(sel.value); fill(); };
    var tm = setInterval(function () { if (MI.lastMsg) last.textContent = MI.lastMsg; mon.textContent = MI.log.slice().reverse().join('\n') || '(nada todavía)'; }, 200);
    var m = modal('MIDI desde la ' + MCH.name, w, [{ label: 'Cerrar' }]);
    m.onClose(function () { clearInterval(tm); });
    MI.onList = fill;
    MI.init().then(fill).catch(function (e) { last.textContent = e.message || String(e); sel.disabled = true; });
  }

  // ---------- otras apps (sh-core) ----------
  function padItem(p) { return { name: (p.name || p.id), kind: 'pad', wav: p.data.slice().buffer, sr: p.sr, secs: p.frames / p.sr, meta: { pad: p.id, app: SPL.app } }; }
  async function patternItem() {
    var P = S.P, pat = S.pat; if (!P || !pat) return null;
    var ab = await SPL.audio.renderPattern(P, pat, 1, 0);
    return { name: P.name + ' ' + pat.id, kind: 'loop', audio: ab, bpm: pat.bpm, meta: { pattern: pat.id, app: SPL.app } };
  }
  function sendItems(items) {
    var H = SHC(); if (!H) { SPL.toast('Falta sh-core: no se puede enviar a otras apps', 'warn'); return; }
    H.ui.sendSheet({ from: ME, kinds: items.map(function (i) { return i.kind; }), count: items.length, getItems: async function () { return items; } });
  }
  /* 26.12.17: paquete «sonidos + secuencia» (sh-core 1.8.1) de SampledHead App (generadores, banco del sampler) o CrazyHead:
     cada grupo de sonidos (batería, bajo, teclas…) va a un banco de pads libre y la secuencia a un patrón nuevo, con el tempo
     que trae. Bajo y teclas llegan en GATE (la nota manda en la duración). */
  async function acceptPack(list) {
    var P = S.P, notesIt = list.filter(function (x) { return x.kind === 'notes'; })[0], sounds = list.filter(function (x) { return x.wav; });
    var info = (notesIt || sounds[0] || {}).meta || {}, pk = info.pack || {};
    if (!P) { await loadProject(M.newProject(pk.name || 'Recibido de otras apps')); P = S.P; }
    var roles = []; sounds.forEach(function (x) { var r = (x.meta && x.meta.role) || 's'; if (roles.indexOf(r) < 0) roles.push(r); });
    var used = {}, bankOf = {}, free = SPL.BANKS.filter(function (b) { for (var i = 0; i < 16; i++) { var pd = P.padById[SPL.padLabel(b, i)]; if (pd && M.hasSound(pd)) return false; } return true; });
    // cada grupo necesita bancos enteros libres (16 pads por banco)
    for (var r = 0; r < roles.length; r++) {
      var g0 = sounds.filter(function (x) { return ((x.meta && x.meta.role) || 's') === roles[r]; }),
        n = g0.some(function (x) { return x.meta && x.meta.pos; }) ? 1 + Math.max.apply(null, g0.map(function (x) { return x.meta.slot | 0; })) : g0.length, need = Math.ceil(n / 16), got = [];
      for (var k = 0; k < free.length && got.length < need; k++) if (!used[free[k]]) { got.push(free[k]); used[free[k]] = 1; }
      if (got.length < need) { SPL.toast('No quedan bancos de pads libres para «' + (pk.name || 'lo recibido') + '»: libera un banco o crea un proyecto nuevo', 'warn'); return false; }
      bankOf[roles[r]] = got;
    }
    var slotPad = {};   // slot → id del pad
    for (var r2 = 0; r2 < roles.length; r2++) {
      var role = roles[r2], grp = sounds.filter(function (x) { return ((x.meta && x.meta.role) || 's') === role; })
        .sort(function (a, b) { return (a.meta.slot | 0) - (b.meta.slot | 0); });
      for (var j = 0; j < grp.length; j++) {
        var it = grp[j], at = it.meta && it.meta.pos ? (it.meta.slot | 0) : j, id = SPL.padLabel(bankOf[role][Math.floor(at / 16)] || bankOf[role][0], at % 16);   // pos: el mismo pad que en el banco de origen
        var nm = String((it.meta && it.meta.label) || it.name || 'audio').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60);
        var pad = await loadAudioIntoPad(id, new File([it.wav], nm + '.wav', { type: 'audio/wav' }));
        if (pad) { pad.name = nm.slice(0, 23); if (it.meta && it.meta.gate) pad.gate = true; }
        if (it.meta && (it.meta.ref != null || it.meta.slot != null)) slotPad[it.meta.ref != null ? it.meta.ref : it.meta.slot] = id;
      }
    }
    var msg = sounds.length + ' sonido(s) en ' + roles.map(function (r) { return bankOf[r].join('/'); }).join(', ');
    if (notesIt && notesIt.notes && notesIt.notes.length) {
      var pb = bankOf[roles[0]] ? bankOf[roles[0]][0] : 'A', pid = null;
      var emptyPat = function (x) { return x && !Object.keys(x.clips || {}).some(function (k) { return (x.clips[k] || []).length; }); };
      [pb].concat(SPL.BANKS).some(function (b) { for (var i = 1; i <= 16; i++) { var c = b + String(i).padStart(2, '0'), ex = M.patternById(P, c); if (!ex || (emptyPat(ex) && ex.isNew)) { pid = c; return true; } } return false; });
      if (pid && M.patternById(P, pid)) M.deletePattern(P, M.patternById(P, pid));   // el patrón vacío de un proyecto nuevo se aprovecha
      if (!pid) { SPL.toast('No quedan patrones libres: los sonidos se han cargado sin la secuencia', 'warn'); }
      else {
        var hadPats = !M.PER_PATTERN && P.patterns.some(function (x) { return x.id[0] === pid[0] && x.id !== pid; });   // MPC: cada secuencia tiene su tempo
        var pat = M.newPattern(P, pid, null), bpm = notesIt.bpm || 90, tKey = M.PER_PATTERN ? pid : pid[0];
        if (!hadPats) M.setTempo(P, tKey, bpm);
        else if (Math.abs(M.tempoOf(P, pid[0]) - bpm) > .01) SPL.toast('El banco de patrones ' + pid[0] + ' va a ' + M.tempoOf(P, pid[0]) + ' BPM; la secuencia venía a ' + bpm + ' (en la SP el tempo es del banco)', 'warn');
        pat.beats = Math.max(1, Math.round((info.beats || 8) * 1000) / 1000);
        var cnt = 0;
        notesIt.notes.forEach(function (x) {
          var id2 = slotPad[x.p]; if (!id2) return;
          var b = id2[0], k = M.padNote(Number(id2.slice(1)) - 1);
          (pat.clips[b] = pat.clips[b] || []).push({ t: Math.max(0, x.t), d: Math.max(.05, x.d || .25), v: Math.max(1, Math.min(127, Math.round(x.v || 100))), k: k });
          cnt++;
        });
        Object.keys(pat.clips).forEach(function (b) { pat.clips[b].sort(function (a, c) { return a.t - c.t; }); });
        M.tracks(P); var fk = Object.keys(pat.clips).sort()[0]; if (fk) S.trackIdx = fk;   // 26.12.43: se ve la secuencia al momento
        selectPattern(pat);
        msg += ' · ' + (M.PER_PATTERN ? 'secuencia ' : 'patrón ') + pid + ' con ' + cnt + ' notas a ' + M.tempoOf(P, tKey) + ' BPM';
      }
    }
    SPL.modified = true; fullRefresh();
    SPL.toast('Recibido de ' + (pk.from || (list[0] && list[0].from) || 'otra app') + ': ' + msg, 'ok');
    SPL.step && SPL.step('Paquete recibido: ' + msg);
    return true;
  }
  async function acceptItems(items) {
    var packs = {}, rest = [];
    items.forEach(function (it) { var k = it.meta && it.meta.pack && it.meta.pack.id; if (k) (packs[k] = packs[k] || []).push(it); else rest.push(it); });
    var any = false;
    for (var key in packs) if (await acceptPack(packs[key])) any = true;
    if (!rest.length) return any;
    items = rest;
    if (!S.P) await loadProject(M.newProject('Recibido de otras apps'));
    var P = S.P, start = S.padId && !P.padById[S.padId] ? S.padId : null, used = 0;
    for (var k = 0; k < items.length; k++) {
      var it = items[k]; if (!it.wav) continue;
      var id = start && k === 0 ? start : null;
      if (!id) { for (var b = 0; b < SPL.BANKS.length && !id; b++) { var bank = SPL.BANKS[(SPL.BANKS.indexOf(S.padBank) + b) % SPL.BANKS.length]; for (var i = 0; i < 16; i++) { var c = SPL.padLabel(bank, i); if (!P.padById[c]) { id = c; break; } } } }
      if (!id) { SPL.toast('No quedan pads libres', 'warn'); break; }
      await loadAudioIntoPad(id, new File([it.wav], String(it.name || 'audio').replace(/[\\\/:*?"<>|]+/g, '-').slice(0, 60) + '.wav', { type: 'audio/wav' }));
      used++;
    }
    if (used) SPL.toast(used + ' audio(s) cargados en pads', 'ok');
    return used > 0 || any;
  }
  var menu = null;
  function exportMidi() {
    var P = S.P, pat = S.pat; if (!P || !pat) return;
    var r = SPL.live.patternToMidi(P, pat);
    if (!r.notes) { SPL.toast('El patrón ' + pat.id + ' no tiene notas', 'warn'); return; }
    SPL.downloadBlob(new Blob([r.bytes], { type: 'audio/midi' }), M.cleanName(P.name || SPL.app) + ' ' + pat.id + '.mid');
    status('Patrón ' + pat.id + ' exportado a MIDI: ' + r.notes + ' nota(s) en ' + r.tracks + ' pista(s)');
  }
  /* Convertir: el proyecto abierto como proyecto de la SP-404MK2 o de la MPC Sample (zip para la tarjeta o para abrir en la otra app) */
  async function exportAs(kind) {
    var P = S.P; if (!P) return;
    try {
      SPL.audio.player.stop(true);
      var label = kind === 'sp' ? 'SP-404MK2' : 'MPC Sample';
      status('Convirtiendo a proyecto de la ' + label + '…');
      SPL.step('Exportar como proyecto de la ' + label);
      var r = kind === 'sp' ? await SPL.spfile.exportZip(P, function (f, t) { status(t); }) : await SPL.mpc.exportZip(P);
      SPL.downloadBlob(r.blob, r.name);
      status('Proyecto de la ' + label + ' descargado: ' + r.name);
      var w = el('div');
      w.appendChild(el('p', null, kind === 'sp'
        ? 'Dentro va la carpeta PROJECT_01 (PADCONF.BIN, SMPL y PTN). Para llevarlo a la SP: ábrelo en SP Live Head y usa «Enviar el proyecto a la SP-404MK2» con la SP por USB.'
        : 'Dentro va la carpeta del proyecto (el .xpj y su carpeta «…_[ProjectData]»). Cópiala a MPC-Sample/Projects de la tarjeta de la MPC (SD Card Access o Melodee) y ábrela desde Project › Load.'));
      if (r.warnings && r.warnings.length) { w.appendChild(el('p', null, 'Avisos de la conversión:')); r.warnings.forEach(function (t) { w.appendChild(el('p', 'note', '• ' + t)); }); }
      modal('Proyecto de la ' + label, w, [{ label: 'Cerrar' }]);
    } catch (e) { SPL.fail(e, 'exportar como proyecto de la ' + kind); }
  }
  U.exportAs = exportAs;
  U.exportMove = exportMove;
  U.refreshTitle = refreshTitle;
  function setupMenu() {
    var H = SHC();
    if (!H || !H.ui || !H.ui.menu) { $('btn-menu').hidden = true; return; }
    var it = function (label, icon, run, hint, show) { return { label: label, icon: icon, run: run, hint: hint, show: show }; };
    var has = function () { return !!S.P; };
    menu = H.ui.menu({
      me: ME, name: SPL.app, version: SPL.version, button: '#btn-menu',
      proyecto: [it('Proyecto nuevo', '✚', newProject), it('Abrir proyecto (.zip / .' + EXT + ')…', '📂', function () { $('btn-open').click(); }, 'De la ' + MCH.name + ', de la app o de Ableton'),
        it(MCH.folderLabel || 'Abrir carpeta de la SP…', '🗂', function () { $('btn-folder').click(); }), it('Mis proyectos', '📚', libraryDialog),
        it('Guardar', '💾', function () { saveInApp(); }, 'En la app (Ctrl/Cmd+S)', has),
        it('Pantallas de la SP (arranque y salvapantallas)…', '🖥', function () { SPL.screens.dialog(U); }, 'Dibujar, importar una imagen, biblioteca', function () { return has() && MCH.id === 'sp'; }),
        it('Cambiar el nombre del proyecto…', '✎', renameProjectDialog, FEAT.usb ? 'En la app, en «Mis proyectos» y en la SP' : 'En la app y en «Mis proyectos»', has), it('Descargar archivo del proyecto (.' + EXT + ')', '⬇', saveFileCopy, 'Para llevarlo a otro dispositivo', has)],
      importar: [it(MCH.deviceLabel || 'SP-404MK2 por USB', '🔌', function () { SPL.dev.dialog(U); }, MCH.deviceHint || 'Proyectos, archivos y pads de la máquina'),
        it('Cargar audio en el pad elegido', '🎵', function () { if (S.P) pickAudio(S.padId || SPL.padLabel(S.padBank, 0)); }, 'Uno o varios (van a los pads siguientes)', has),
        it('Cargar una carpeta de audios', '🗂', function () { if (S.P) pickFolder(S.padId || SPL.padLabel(S.padBank, 0)); }, 'Desde el pad elegido', function () { return !!S.P && canFolder(); }),
        it('MIDI desde la ' + MCH.name, '🎹', midiDialog, null, function () { return FEAT.midi !== false; })],
      exportar: [it('Enviar el proyecto a la ' + MCH.name + '…', '⬆', sendOpenToSp, 'A un hueco vacío o sustituyendo uno (con copia antes)', function () { return has() && !!FEAT.usb; }),
        it('Guardar patrones en la ' + MCH.name, '⬆', saveToSpDialog, 'Proyecto abierto desde la SP por USB', function () { return !!(FEAT.usb && S.P && S.P.fromDevice && SPL.dev.connected()); }),
        it('Canales para Ableton y nombres…', '🎚', channelsDialog, 'Agrupa pads en pistas (Baterías, Bajo, Samples…)', has),
        it('Exportar a Ableton Live 12', '🎛', exportLive, 'Zip con el .als y las muestras', has),
        it('Exportar a Ableton Move…', '▦', exportMove, 'Un set (.ablbundle) con 4 pistas y 8 patrones', has),
        it('Exportar como proyecto de la SP-404MK2 (.zip)', '🔁', function () { exportAs('sp'); }, MCH.id === 'sp' ? 'Para la tarjeta o para enviarlo a la SP' : 'Convertir para la SP-404MK2 (se abre en SP Live Head)', has),
        it('Exportar como proyecto de la MPC Sample (.zip)', '🔁', function () { exportAs('mpc'); }, MCH.id === 'mpc' ? 'Para la tarjeta de la MPC (MPC-Sample/Projects)' : 'Convertir para la MPC Sample (se abre en MPC-Head y en la MPC)', has),
        it('Enviar el proyecto a la MPC Sample…', '⬆', function () { SPL.dev.sendDialog(U); }, 'Con Melodee por USB-C o la tarjeta en SD Card Access', function () { return has() && !!(SPL.dev && SPL.dev.sendDialog); }),
        it('Bounce: patrón → pad…', '⏺', function () { SPL.padTools.bounceDialog(U, function (id) { S.padId = id; S.padBank = id[0]; fullRefresh(); }); }, 'Graba el patrón y lo pone en un pad libre', function () { return !!(S.P && S.pat); }),
        it('Exportar el patrón a MIDI (.mid)', '🎼', exportMidi, 'Una pista por pista de Ableton', function () { return !!(S.P && S.pat); }), it('Exportar audio (WAV / MP3)…', '🔊', exportAudioDialog, 'Las escenas que elijas', has)],
      apps: { kinds: ['pad', 'loop', 'kit', 'notes'], sendHint: 'El pad elegido (o el patrón como audio)', accept: acceptItems,
        provide: async function () { var P = S.P; if (!P) return null; var p = S.padId && P.padById[S.padId]; return p && M.hasSound(p) ? [padItem(p)] : [await patternItem()]; },
        extra: [it('Enviar el patrón (audio) a otra app…', '🔁', async function () { var x = await patternItem(); if (x) sendItems([x]); }, null, has)] },
      ayuda: [it('Avisos del proyecto', '⚠', function () { $('btn-warn').click(); }, null, has),
        it('Mapa de todos los bancos y espacio', '▦', function () { SPL.padTools.mapDialog(U); }, null, has),
        it('Guía de la ' + MCH.name + ' (Chuleta Beat)', '📖', function () { var H = SHC(); if (H && H.open) H.open('chuleta'); else window.open('https://sampledhead-dot.github.io/Chuleta-beat/', '_blank'); }, 'Atajos y funciones de la máquina, en castellano')],
      report: function () { SPL.downloadReport(SPL.lastError, SPL.lastWhere || 'menú'); }
    });
  }

  // ---------- arranque ----------
  // ---------- vistas en el móvil: Pads · Patrones · Notas ----------
  U.isMobile = function () { return window.matchMedia('(max-width: 900px)').matches; };
  U.view = function (v) {
    var ed = $('editor'); S.view = v;
    ed.classList.remove('view-pads', 'view-pats', 'view-roll'); ed.classList.add('view-' + v);
    Array.prototype.forEach.call(document.querySelectorAll('#mtabs button'), function (b) { b.classList.toggle('on', b.getAttribute('data-v') === v); });
    if (v === 'roll') requestAnimationFrame(function () { SPL.roll.layout(); });
    $('editor').querySelector('.main').scrollTop = 0;
  };
  U.init = function () {
    U.view('pads');
    Array.prototype.forEach.call(document.querySelectorAll('#mtabs button'), function (b) { b.onclick = function () { U.view(b.getAttribute('data-v')); }; });
    $('btn-tmore').onclick = function () { var on = $('editor').classList.toggle('tmore'); $('btn-tmore').classList.toggle('on', on); };
    $('ver').textContent = 'v' + SPL.version;
    $('foot-ver').textContent = SPL.app + ' v' + SPL.version;
    SPL.roll.init($('roll-wrap'));
    SPL.edit.GRIDS.forEach(function (g) { var o = document.createElement('option'); o.value = g.id; o.textContent = g.label; if (g.id === S.grid) o.selected = true; $('grid').appendChild(o); });
    var fi = $('file'), fd = $('folder');
    $('btn-open').onclick = function () { fi.value = ''; fi.click(); };
    $('btn-open2').onclick = $('btn-open').onclick;
    fi.onchange = function () { if (fi.files[0]) openFile(fi.files[0]); };
    $('btn-folder').onclick = function () { fd.value = ''; fd.click(); };
    $('btn-folder2').onclick = $('btn-folder').onclick;
    fd.onchange = function () { if (fd.files && fd.files.length) openFile(fd.files); };
    $('btn-new').onclick = $('btn-new2').onclick = newProject;
    $('btn-save').onclick = function () { saveInApp(); };
    $('btn-wav').onclick = exportAudioDialog;
    $('btn-live').onclick = exportLive;
    $('btn-lib').onclick = $('btn-lib2').onclick = libraryDialog;
    $('btn-usb').onclick = $('btn-usb2').onclick = function () { SPL.dev.dialog(U); };
    $('btn-midi').onclick = midiDialog;
    $('btn-report').onclick = function () { SPL.downloadReport(SPL.lastError, SPL.lastWhere || 'botón del informe'); };
    $('btn-warn').onclick = function () {
      var P = S.P, box = $('warn-box');
      box.hidden = !box.hidden; box.innerHTML = '';
      if (!P || !P.warnings.length) box.appendChild(el('p', null, 'Sin avisos.'));
      else P.warnings.forEach(function (w) { box.appendChild(el('p', null, '• ' + w)); });
    };
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      if (!e.dataTransfer) return;
      filesFromDrop(e.dataTransfer).then(function (list) {
        if (S.P && list.length && list.every(isAudio)) { loadManyIntoPads(S.padId || SPL.padLabel(S.padBank, 0), list); return; }
        if (list.length === 1) openFile(list[0]); else if (list.length) openFile(list);
      });
    });
    SPL.dev.onChange(devChanged);
    function devChanged() {
      var V = SPL.dev, on = V.connected();
      $('btn-usb').classList.toggle('on', on);
      var b = $('dev-badge'); b.hidden = !on;
      b.textContent = !on ? '' : V.badgeText ? V.badgeText(S.P) : (V.liveTarget(S.P) ? '● Editando en la SP · proyecto ' : 'SP conectada · proyecto ') + ((V.st && V.st.project | 0) + 1);
      b.classList.toggle('live', on && V.liveTarget(S.P));
      spButton();
      if (S.P && !devChanged.inRefresh) renderPadEditor();
    }
    U.devChanged = devChanged;
    SPL.dev.onFollow = onSpFollow;
    SPL.dev.onProjectChange = onSpProject;
    SPL.dev.onTempoFromSp = function (ch) {         // tempo cambiado en la propia SP
      if (SPL.audio.player.playing && SPL.audio.player.pat) SPL.audio.player.setBpm(SPL.audio.player.pat.bpm);
      tempoRefresh(); SPL.toast('Tempo cambiado en la SP: ' + ch.join(', '), 'ok');
    };
    $('btn-pat-sp').onclick = saveToSpDialog;
    SPL.midi.onPad = onMidiPad;
    SPL.midi.onTransport = function (k) { togglePlay(k === 'start' ? 'start' : 'stop'); };
    if (SPL.midi.supported()) { try { if (localStorage.getItem(SPL.MACHINE.key + '.midiIn')) SPL.midi.init().then(function () { $('btn-midi').classList.toggle('on', !!SPL.midi.input); }).catch(function () { }); } catch (e) { } }

    $('btn-play').onclick = function () { togglePlay(); };
    $('btn-rec').onclick = function () { S.rec = !S.rec; syncTransport(); if (S.rec && !SPL.audio.player.playing) SPL.toast('Pulsa ▶ y toca los pads (en pantalla o los de la SP por MIDI): se graba en el patrón', 'ok'); };
    $('btn-undo').onclick = function () { undoRedo(false); };
    $('btn-redo').onclick = function () { undoRedo(true); };
    // Tempo como en la SP: es del banco (o del proyecto con TEMPO SEL = PROJECT); lo siguen todos sus patrones
    $('proj-name').onclick = function () { if (S.P) renameProjectDialog(); };
    $('bpm').onchange = function () {
      var P = S.P, pat = S.pat; if (!P || !pat) return;
      var shown = $('bpm').getAttribute('data-bank'), b = M.PER_PATTERN ? (P.tempo && P.tempo.sel === 'project' ? M.bankOf(pat.id) : (shown && shown !== 'null' ? shown : pat.id)) : (shown != null && shown !== '' ? Number(shown) : M.bankOf(pat.id));   // el banco (SP) o la secuencia (MPC) que enseñaba el campo
      var v = Math.round(SPL.clamp(parseFloat($('bpm').value) || 90, M.TEMPO_MIN, M.TEMPO_MAX) * 10) / 10;
      if (Math.abs(M.tempoOf(P, b) - v) < 0.005) { tempoRefresh(); return; }
      var aff = M.setTempo(P, b, v); SPL.modified = true; refreshTitle();
      SPL.dev.liveTempo(P, b, v);
      if (SPL.audio.player.playing && SPL.audio.player.pat) SPL.audio.player.setBpm(SPL.audio.player.pat.bpm);
      tempoRefresh();
      SPL.toast((P.tempo.sel === 'project' ? 'Tempo del proyecto: ' : M.PER_PATTERN ? 'Tempo de ' + b + ': ' : 'Tempo del banco ' + SPL.BANKS[b] + ': ') + SPL.fmtBpm(v) + ' BPM (' + aff.length + ' patrón' + (aff.length === 1 ? '' : 'es') + ')', 'ok');
    };
    $('tempo-sel').onchange = function () {
      var P = S.P; if (!P) return;
      var sel = $('tempo-sel').value; M.setTempoSel(P, sel); SPL.modified = true; refreshTitle();
      SPL.dev.liveTempoSel(P, sel);
      if (SPL.audio.player.playing && SPL.audio.player.pat) SPL.audio.player.setBpm(SPL.audio.player.pat.bpm);
      tempoRefresh();
      SPL.toast(sel === 'project' ? 'Todos los patrones van al tempo del proyecto (' + SPL.fmtBpm(P.tempo.project) + ' BPM)' : M.PER_PATTERN ? 'Cada secuencia vuelve a su tempo' : 'Cada banco vuelve a su tempo', 'ok');
    };
    $('ts').onchange = function () {
      var m = $('ts').value.split('/');
      patEdit(function (p) { SPL.edit.setTimeSig(p, Number(m[0]), Number(m[1])); });
      if (MCH.tsGlobal && S.P) {      // MPC Sample: un compás para todas las secuencias del proyecto
        var n = 0;
        S.P.patterns.forEach(function (q) { if (q !== S.pat && (q.tsNum !== Number(m[0]) || q.tsDen !== Number(m[1]))) { var b = SPL.edit.snapshot(q); SPL.edit.setTimeSig(q, Number(m[0]), Number(m[1])); SPL.edit.commit(q, b); n++; } });
        if (n) { SPL.toast('En la ' + MCH.name + ' el compás es de todo el proyecto: cambiado en ' + (n + 1) + ' secuencias', 'ok'); U.changed(); }
      }
    };
    $('bars').onchange = function () { var v = SPL.clamp(Math.round(parseFloat($('bars').value) || 1), 1, 64); patEdit(function (p) { SPL.edit.setBars(p, v); }); };
    $('btn-double').onclick = function () { patEdit(function (p) { if (p.beats < 64 * 4) SPL.edit.double(p); }); };
    $('grid').onchange = function () { S.grid = $('grid').value; SPL.audio.player.swingGrid = swingGrid(); $('btn-quant').disabled = (S.grid === 'free'); SPL.roll.redraw(); };
    $('btn-quant').onclick = function () {
      var g = SPL.edit.gridBeats(S.grid), cnt = 0;
      patEdit(function (p) { cnt = SPL.edit.quantize(p, g); });
      SPL.toast('Cuantizado a ' + $('grid').selectedOptions[0].textContent + ': ' + cnt + ' nota(s) movida(s)', 'ok');
    };
    $('swing').oninput = function () { S.swing = Number($('swing').value); $('swing-v').textContent = S.swing + '%'; SPL.audio.player.swing = S.swing; SPL.audio.player.swingGrid = swingGrid(); };
    var ro = $('rec-offset'); ro.value = SPL.audio.player.recOffsetMs || 0;
    ro.onchange = function () { var v = SPL.clamp(Math.round(Number(ro.value) || 0), -300, 500); ro.value = v; SPL.audio.player.recOffsetMs = v; try { localStorage.setItem(SPL.MACHINE.key + '.recOffset', String(v)); } catch (e) { } };
    $('btn-swing').onclick = function () {
      if (S.swing <= 50) { SPL.toast('Sube el swing por encima de 50 % para aplicarlo', 'warn'); return; }
      var pct = S.swing, g = swingGrid();
      patEdit(function (p) { SPL.edit.applySwing(p, g, pct); });
      $('swing').value = 50; $('swing').oninput();
      SPL.toast('Swing aplicado a las notas', 'ok');
    };
    $('zoom').oninput = function () { S.ppb = Number($('zoom').value); SPL.roll.layout(); };
    $('tool-draw').onclick = function () { S.tool = 'draw'; syncTransport(); };
    $('tool-erase').onclick = function () { S.tool = 'erase'; syncTransport(); };
    $('btn-clear-track').onclick = function () { if (S.pat && S.trackIdx != null) patEdit(function (p) { SPL.edit.clearTrack(p, S.trackIdx); }); };
    $('btn-pat-clear').onclick = function () { if (S.pat) patEdit(function (p) { SPL.edit.clearPattern(p); }); };
    $('btn-pat-dup').onclick = function () {
      var P = S.P, pat = S.pat; if (!pat) return;
      var id = nextFree(pat.id[0]);
      if (!id) { SPL.toast('No quedan huecos libres', 'warn'); return; }
      var np = M.newPattern(P, id, pat);
      SPL.edit.copyInto(pat, np);
      var msg = 'Patrón duplicado en ' + id;
      if (id[0] !== pat.id[0]) msg += tempoForCopy(P, pat, np);
      SPL.modified = true; selectPattern(np);
      SPL.toast(msg, 'ok');
    };
    $('btn-pat-del').onclick = function () {
      var P = S.P, pat = S.pat; if (!pat) return;
      if (P.patterns.length <= 1) { SPL.toast('Debe quedar al menos un patrón', 'warn'); return; }
      if (SPL.edit.countNotes(pat) && !confirm('¿Eliminar el patrón ' + pat.id + ' con sus notas?')) return;
      SPL.audio.player.stop(true);
      M.deletePattern(P, pat);
      SPL.modified = true; selectPattern(P.patterns[0]);
    };
    window.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      var mod = e.ctrlKey || e.metaKey, k = e.key;
      if (!$('modal').hidden) { if (k === 'Escape') { $('modal').hidden = true; } return; }
      if (document.querySelector('.shm-ov.on, .shc-ov')) return;
      if (mod && k.toLowerCase() === 's') { e.preventDefault(); if (S.P) saveInApp(); return; }
      if (typing && !(mod && (k.toLowerCase() === 'z' || k.toLowerCase() === 'y'))) { if (k === 'Enter') e.target.blur(); return; }
      if (S.keyPads && !mod && !e.altKey && S.P) { var kp = keyPad(k.toLowerCase()); if (kp) { e.preventDefault(); if (!e.repeat && !keyDown[k.toLowerCase()]) { keyDown[k.toLowerCase()] = kp; padAction(kp, true, null, true, e.timeStamp); } return; } }
      if (k === ' ') { e.preventDefault(); togglePlay(); }
      else if (k === 'Delete' || k === 'Backspace') { if (SPL.roll.deleteSelected()) e.preventDefault(); }
      else if (mod && k.toLowerCase() === 'z') { e.preventDefault(); undoRedo(e.shiftKey); }
      else if (mod && k.toLowerCase() === 'y') { e.preventDefault(); undoRedo(true); }
      else if (mod && k.toLowerCase() === 'a') { e.preventDefault(); SPL.roll.selectAll(); }
      else if (k === 'Escape') { S.sel.clear(); SPL.roll.redraw(); }
      else if (!mod && k.toLowerCase() === 'e') { S.tool = S.tool === 'erase' ? 'draw' : 'erase'; syncTransport(); }
    });
    window.addEventListener('keyup', function (e) { var k = (e.key || '').toLowerCase(), id = keyDown[k]; if (id) { delete keyDown[k]; padAction(id, false, null, true, e.timeStamp); } });
    window.addEventListener('beforeunload', function (e) { if (SPL.modified) { e.preventDefault(); e.returnValue = ''; } });
    SPL.audio.player.onStop = function () { syncTransport(); SPL.roll.redraw(); };
    setupMenu();
    SPL.step('Interfaz lista');
  };
  document.addEventListener('DOMContentLoaded', function () { try { U.init(); } catch (e) { SPL.fail(e, 'iniciar la interfaz'); } });
})();
