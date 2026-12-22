/* SP Live Head — la SP-404MK2 por USB: conectar, ver sus 16 proyectos, abrir uno en la app, copia de seguridad,
 * gestor de archivos (memoria interna y tarjeta SD) y enviar/traer pads.
 * Transporte: APK de SampledHead (window.SHUsb), Web Serial (Chrome/Edge y programa SampledHead de escritorio) o WebUSB.
 * Prioridad (decisión del usuario): la gestión de proyectos y archivos manda sobre el MIDI. El MIDI va por la otra interfaz
 * USB de la SP (audio/MIDI 0582:0281), así que pueden convivir donde el sistema permita las dos (ver midi.js).
 */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var V = SPL.dev = { d: null, st: null, info: null, kind: '' };
  var S4 = function () { return window.TP && window.TP.sp404; };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function fmtSize(n) { return n == null ? '' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B'; }
  var listeners = [];
  V.onChange = function (fn) { listeners.push(fn); };
  function changed() { listeners.forEach(function (f) { try { f(V); } catch (e) { console.warn(e); } }); }

  V.available = function () { var s = S4(); return s ? s.available() : ''; };
  V.connected = function () { return !!(V.d && !V.d.closed); };

  V.connect = async function () {
    if (V.connected()) return V.d;
    var s = S4(); if (!s) throw new Error('Falta el módulo de conexión con la SP');
    SPL.step('Conectando con la SP-404MK2 por USB');
    var d = await s.connect(function (m) { console.log('[SP] ' + m); });
    V.d = d; V.kind = d.kind || '';
    d.onLost = function (why) { SPL.toast('SP-404MK2: ' + why, 'warn'); V.d = null; changed(); };
    d.onGlitch = function (why) { SPL.step('SP: aviso en la línea USB (' + why + '); la conexión sigue'); };
    d.onReadRetry = function (path, off, e, step) { SPL.step('SP: se repite una parte de ' + path.split('/').pop() + ' (' + (e.message || e) + '); ahora en trozos de ' + Math.round(step / 1024) + ' KB'); };
    function onSt(st, pushed) {
      if (V.restoring) { V.st = st; return; }
      var old = V.st; V.st = st; follow(st, pushed);
      if (!old || old.project !== st.project) { refreshInfo(); projectChanged(st.project); }
      else if (old.bank !== st.bank || old.pad !== st.pad) changed();
    }
    d.onStatus = function (st) { onSt(st, false); };
    d.onPush = function (m) {                    // golpe de pad en la SP: se pregunta ya cuál
      fl.pushes++;
      try {                                      // el aviso trae los ajustes del proyecto: tempos cambiados en la SP
        var pl = m && m.p; if (pl && pl.length >= 3 + 22 * 4 && V.st && pl[1] === V.st.project) {
          var ws = []; for (var i = 0; i < 28 && 3 + i * 4 + 4 <= pl.length; i++) ws.push((pl[3 + i * 4] | (pl[4 + i * 4] << 8) | (pl[5 + i * 4] << 16) | (pl[6 + i * 4] << 24)) >>> 0);
          V.tempoFromWords(SPL.state.P, ws);
        }
      } catch (e) { console.warn(e); }
      if (d.busy) return;
      d.op(d.status.bind(d)).then(function (st) { onSt(st, true); }).catch(function () { });
    };
    clearInterval(V.fast);
    V.fast = setInterval(function () {           // sondeo rápido mientras se sigue a la SP (la app oficial: cada 500 ms)
      if (!V.follow.on || !V.connected() || d.busy || Date.now() - d.lastSent < 140) return;
      d.op(d.status.bind(d)).then(function (st) { d.onStatus(st); }).catch(function () { });
    }, 160);
    V.st = await d.op(d.status.bind(d));
    await refreshInfo();
    SPL.step('SP conectada (' + V.kind + '), proyecto ' + (V.st.project + 1));
    return d;
  };
  /* ---- Seguir a la SP, como la app de Roland: el pad que tocas (o eliges) en la SP se elige en la app ---- */
  V.follow = { on: true, sound: false, project: true, edit: true };
  try { var fs = JSON.parse(localStorage.getItem('splive.follow') || 'null'); if (fs) { V.follow.on = fs.on !== false; V.follow.sound = !!fs.sound; V.follow.project = fs.project !== false; V.follow.edit = fs.edit !== false; } } catch (e) { }
  V.saveFollow = function () { try { localStorage.setItem('splive.follow', JSON.stringify(V.follow)); } catch (e) { } };
  var fl = { id: null, pos: 0xFFFFFFFF, hitAt: 0, raw: '', hits: 0, pushes: 0, polls: 0, lastLog: 0, live: null };
  /* Lo que llega de la SP, para verlo en la ventana de la SP y en el informe (diagnóstico del seguimiento) */
  V.liveText = function () {
    var st = V.st || {};
    if (!V.connected()) return '';
    var pid = st.bank != null && st.bank <= 9 && st.pad <= 15 ? M.BANKS[st.bank] + ('0' + (st.pad + 1)).slice(-2) : '—';
    return 'Recibiendo de la SP: proyecto ' + ((st.project | 0) + 1) + ' · pad ' + pid + ' · ' + (st.pos === 0xFFFFFFFF || st.pos == null ? 'en silencio' : 'sonando') +
      (st.menu ? ' · pantalla de ajustes' : '') + ' · golpes vistos ' + fl.hits + ' · avisos 7D ' + fl.pushes + ' · lecturas ' + fl.polls;
  };
  V.onFollow = null;                              // lo pone la interfaz: function (id, hit, st)
  V.statusText = function () { return fl.raw; };
  function follow(st, pushed) {
    if (!st || st.bank == null) return;
    fl.polls++;
    // bytes del estado sin la posición (8–11): si cambian se anota en el informe, para descifrar lo que falta (¿modo patrón?)
    var raw = (st.raw || []).map(function (b, i) { return i >= 8 && i <= 11 ? '..' : ('0' + b.toString(16)).slice(-2); }).join(' ');
    if (raw && raw !== fl.raw) SPL.step('SP estado: ' + raw);
    fl.raw = raw;
    // byte 12 = 4: la SP enseña una pantalla de ajustes; los pads siguen eligiéndose, así que también se siguen (antes se ignoraban)
    if (st.bank > 9 || st.pad > 15) { fl.pos = st.pos; return; }
    var id = M.BANKS[st.bank] + ('0' + (st.pad + 1)).slice(-2), now = Date.now();
    var none = st.pos === 0xFFFFFFFF, prevNone = fl.pos === 0xFFFFFFFF, P = SPL.state.P, pad = P && P.padById[id];
    var restart = !none && (prevNone || id !== fl.id || (pad && pad.reverse ? st.pos > fl.pos + 4800 : st.pos + 4800 < fl.pos));
    var hit = pushed || (restart && now - fl.hitAt > 250);
    var sel = id !== fl.id;
    fl.id = id; fl.pos = st.pos;
    if (hit) {
      fl.hitAt = now; fl.hits++;
      if (id !== fl.lastLogId || now - fl.lastLog > 1500) { fl.lastLog = now; fl.lastLogId = id; SPL.step('SP: golpe en ' + id + (pushed ? ' (aviso 7D)' : ' (posición)') + ' · golpes ' + fl.hits + ' · avisos ' + fl.pushes); }
    } else if (sel) SPL.step('SP: pad elegido ' + id);
    if ((hit || sel) && V.follow.on && V.onFollow) V.onFollow(id, hit, st);
    if (fl.live && document.body.contains(fl.live)) fl.live.textContent = V.liveText();
  }

  /* La SP ha cambiado de proyecto (en la máquina): la app lo abre, como la de Roland */
  V.onProjectChange = null;                       // lo pone la interfaz: function (n 1–16)
  function projectChanged(p0) {
    if (V.expectProject === p0) { V.expectProject = null; return; }
    if (V.follow.project && V.onProjectChange) V.onProjectChange(p0 + 1);
  }
  /* La app cambia el proyecto de la SP (para abrirlo, o para guardar en él) */
  V.selectProject = async function (n) {
    var d = V.d; if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    if (V.st && V.st.project === n - 1) return V.st;
    V.expectProject = n - 1;
    V.st = await d.selectProject(n - 1);
    await refreshInfo();
    SPL.step('SP cambiada al proyecto ' + n);
    return V.st;
  };
  async function refreshInfo() { try { V.info = await V.d.projectInfo(V.st.project); V.tempoFromWords(SPL.state && SPL.state.P, V.info && V.info.words); } catch (e) { console.warn('[SP] ajustes', e); } changed(); }
  V.refreshInfo = refreshInfo;
  V.disconnect = async function () { clearInterval(V.fast); var d = V.d; V.d = null; changed(); if (d) await d.close().catch(function () { }); };

  /* Abre el proyecto N (1–16) de la SP en la app. Si es el proyecto actual de la SP, los ajustes de los pads se leen en vivo. */
  V.openSeq = 0;
  /* Reintentar una lectura si falla sin perder la conexión (p. ej. la SP manda «Break» mientras carga un proyecto) */
  async function again(fn, what) {
    for (var k = 0; ; k++) {
      try { return await fn(); }
      catch (e) {
        if (e.cancelled || k >= 2 || !V.connected()) throw e;
        SPL.step('SP: reintento ' + (k + 1) + ' (' + what + '): ' + (e.message || e));
        await new Promise(function (r) { setTimeout(r, 900); });
      }
    }
  }
  V.again = again;
  V.openProject = async function (n, onProg) {
    var d = V.d; if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    var seq = ++V.openSeq;
    function alive() { if (seq !== V.openSeq) { var e = new Error('Apertura cancelada: la SP ha cambiado de proyecto'); e.cancelled = true; throw e; } }
    var base = S4().projPath(n), prog = onProg || function () { };
    prog(0, 'Leyendo la lista de archivos…');
    var files = await again(function () { return d.walk(base); }, 'lista de archivos');
    if (!files.some(function (f) { return /\/PADCONF\.BIN$/i.test(f.path); })) throw new Error('El proyecto ' + n + ' está vacío en la SP (no tiene PADCONF.BIN).');
    var cache = {}, done = 0, total = 0;
    files.forEach(function (f) { total += f.size || 0; });
    var list = files.map(function (f) {
      return { path: f.path.slice(base.length + 1), size: f.size, read: async function () {
        if (cache[f.path]) return cache[f.path];
        alive();
        var u = await again(function () { return d.readFile(f.path, function (a) { prog(Math.min(0.99, (done + a) / Math.max(1, total)), 'Bajando ' + f.path.split('/').pop() + '…'); }); }, f.path.split('/').pop());
        done += u.length; cache[f.path] = u; return u;
      } };
    });
    var src = SPL.sp.makeSource(list);
    var opts = { name: (V.info && V.info.names && V.info.names[n - 1]) || ('PROJECT_' + n) };
    if (V.st && V.st.project === n - 1) {
      prog(0.01, 'Leyendo los pads tal como están en la SP…');
      var live = await again(function () { return d.livePads(function (i) { if (i % 16 === 15) prog(0.01, 'Leyendo pads… ' + (i + 1) + '/160'); }); }, 'pads');
      /* Justo después de cambiar de proyecto la SP aún lo está cargando y devuelve los 160 pads vacíos (informe del usuario
         26.12.24, 21:30: proyecto 9 abierto 0,5 s después del cambio → 0 muestras; reabierto luego → las 6). Si PADCONF.BIN
         dice que hay muestras, se espera a que termine y se vuelve a leer. */
      var liveCount = function (lv) { return lv.words.filter(function (w) { return w && w[0] > 0; }).length; };
      if (!liveCount(live)) {
        var pcItem = list.filter(function (x) { return /^PADCONF\.BIN$/i.test(x.path); })[0], fileCount = 0;
        try { var pcb = await pcItem.read(), dv = new DataView(pcb.buffer, pcb.byteOffset, pcb.byteLength); for (var q = 0; q < 160; q++) if (0xA0 + q * 172 + 4 <= pcb.length && dv.getUint32(0xA0 + q * 172) > 0) fileCount++; } catch (e) { }
        for (var tries = 0; fileCount && !liveCount(live) && tries < 16; tries++) {
          if (!tries) SPL.step('SP: la SP aún está cargando el proyecto ' + n + ' (pads vacíos; PADCONF.BIN tiene ' + fileCount + ' muestras); se espera');
          prog(0.01, 'La SP está cargando el proyecto…');
          await new Promise(function (r) { setTimeout(r, 600); }); alive();
          live = await again(function () { return d.livePads(); }, 'pads');
        }
        if (fileCount && !liveCount(live)) { SPL.step('SP: los pads siguen vacíos; se usa PADCONF.BIN'); live = null; }
        else if (fileCount) SPL.step('SP: proyecto cargado; ' + liveCount(live) + ' pads con muestra');
      }
      if (live) {
      try { V.info = await d.projectInfo(n - 1); } catch (e) { console.warn('[SP] ajustes', e); }   // tempos al día
      opts.live = { words: live.words, names: live.names, tempos: V.info ? V.info.tempos : null, setWords: V.info ? V.info.words : null };
      // diagnóstico (informe del usuario 04-12 22:17: ATTACK 0 en la app y 17 en la SP): lo leído en vivo frente a PADCONF.BIN
      try {
        var pci = list.filter(function (x) { return /^PADCONF\.BIN$/i.test(x.path); })[0], pb = await pci.read(), pdv = new DataView(pb.buffer, pb.byteOffset, pb.byteLength), nd = 0;
        for (var qi = 0; qi < 160 && nd < 8; qi++) {
          var lw = live.words[qi]; if (!lw || !lw[0]) continue;
          var diffs = [];
          for (var wk = 3; wk < 31; wk++) { var fv = pdv.getUint32(0xA0 + qi * 172 + wk * 4, false) >>> 0, lv0 = lw[wk] >>> 0; if (fv !== lv0) diffs.push('w' + wk + ' ' + lv0 + '/' + fv); }
          var idq = M.BANKS[Math.floor(qi / 16)] + String(qi % 16 + 1).padStart(2, '0');
          SPL.step('SP: ' + idq + ' en vivo w19–26 = ' + lw.slice(19, 27).join(' ') + (diffs.length ? ' · distinto de PADCONF (vivo/archivo): ' + diffs.join(', ') : ' · igual que PADCONF'));
          nd++;
        }
      } catch (e) { }
      }
    }
    opts.onProgress = function (i, n2, id) { prog(Math.min(0.99, done / Math.max(1, total)), 'Muestra ' + id + ' (' + (i + 1) + '/' + n2 + ')'); };
    var P = await SPL.sp.decode(src, opts);
    alive();
    P.fromDevice = { project: n };
    prog(1, 'Listo');
    return P;
  };

  /* Copia de seguridad de una carpeta (proyecto entero) → zip */
  V.backupFolder = async function (path, onProg) {
    var d = V.d, files = await d.walk(path), z = new JSZip(), total = 0, done = 0;
    files.forEach(function (f) { total += f.size || 0; });
    for (var i = 0; i < files.length; i++) {
      var f = files[i], u = await d.readFile(f.path, function (a) { if (onProg) onProg((done + a) / Math.max(1, total), f.path.split('/').pop()); });
      done += u.length;
      z.file(f.path.slice(path.replace(/\/[^\/]*$/, '').length).replace(/^\//, ''), u);
    }
    return z.generateAsync({ type: 'blob', compression: 'STORE' });
  };

  // ---------- pads: app ⇄ SP ----------
  async function to48k(pad) {
    if (!pad.buf) await SPL.audio.preparePad(null, pad);
    var b = pad.buf, L, R;
    if (b.sampleRate === 48000) { L = b.getChannelData(0); R = b.numberOfChannels > 1 ? b.getChannelData(1) : L; return { L: L, R: R, frames: b.length, ratio: 1 }; }
    var n = Math.max(1, Math.round(b.length * 48000 / b.sampleRate)), off = new OfflineAudioContext(2, n, 48000), src = off.createBufferSource();
    src.buffer = b; src.connect(off.destination); src.start(0);
    var r = await off.startRendering();
    return { L: r.getChannelData(0), R: r.getChannelData(1), frames: r.length, ratio: 48000 / b.sampleRate };
  }
  V.padIndex = function (id) { return M.BANKS.indexOf(id[0]) * 16 + Number(id.slice(1)) - 1; };
  V.padParams = function (pad, ratio, frames) {
    ratio = ratio || 1;
    var s = Math.round(pad.start * ratio), e = Math.min(frames, Math.round(pad.end * ratio)), lt = Math.round(pad.loopTop * ratio);
    return { start: s, end: e, loopTop: Math.max(s, Math.min(e - 1, lt)), level: pad.level, gate: pad.gate ? 1 : 0, loop: pad.loop ? 1 : 0,
      flags: V.flagsFor(pad), playMode: M.playMode(pad), balance: 64 + (pad.pan || 0), mute: pad.mute || 0,
      attack: SPL.clamp(pad.attack | 0, 0, 127), hold: SPL.clamp(pad.hold == null ? 100 : pad.hold | 0, 1, 100), release: SPL.clamp(pad.release | 0, 0, 127), bus: M.busOf(pad),
      tempo: pad.bpm >= 40 && pad.bpm <= 200 ? Math.round(pad.bpm * 100) : null };      // BPM de la muestra (26.12.77): palabra 9, para BPM SYNC
  };
  // ajuste 0x70 = bits (1 Fixed Velocity, 8/16 modo cromático, 32 One Shot): se conservan los que no toca la app
  V.flagsFor = function (pad) { var o = pad.spRaw ? (pad.spRaw[10] >>> 0) & 0xFFFF : 0; return (o & ~32) | ((!pad.gate && !pad.loop) ? 32 : 0); };
  V.toneParams = function (pad) {      // tono según Vinyl (ver M.pitchFromSp)
    if (pad.vinyl === false) return { pitch: Math.max(-12, Math.min(12, pad.pitch | 0)), fine: Math.max(-100, Math.min(100, pad.fine | 0)) };
    var sp = M.spSpeed(pad), c = Math.max(M.SPEED_MIN, Math.min(M.SPEED_MAX, sp));
    if (c !== sp) SPL.toast('Pad ' + pad.id + ': con Vinyl la SP llega de −12 a +7 semitonos; se envía ' + (12 * Math.log2(c / 10000)).toFixed(2), 'warn');
    return { speed: c };
  };
  /* Envía la muestra y los ajustes de un pad de la app al MISMO pad del proyecto actual de la SP (lo sustituye) */
  V.sendPad = async function (pad, toId, onProg) {
    var d = V.d; if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    var idx = V.padIndex(toId || pad.id), bank = Math.floor(idx / 16);
    if (V.info && V.info.protected && V.info.protected[bank]) throw new Error('El banco ' + M.BANKS[bank] + ' está protegido en la SP.');
    var a = await to48k(pad), smp = S4().smpFromFloat(a.L, a.R);
    await d.importSmp(idx, smp, pad.name || pad.id, {}, onProg);
    await d.setPadParams(idx, Object.assign(V.padParams(pad, a.ratio, a.frames), V.toneParams(pad)));
    SPL.step('Pad ' + pad.id + ' enviado a la SP (' + (toId || pad.id) + ')');
  };
  /* Trae un pad del proyecto actual de la SP al pad de la app */
  V.fetchPad = async function (P, id, onProg) {
    var d = V.d, idx = V.padIndex(id);
    var block = await d.op(function () { return d.padBlock(idx); });
    if (!block.has) throw new Error('El pad ' + id + ' está vacío en la SP');
    var smp = await d.readPad(idx, onProg), cv = SPL.sp.smpToWav(smp), w = [];
    for (var k = 0; k < 43; k++) w.push((block.raw[3 + k * 4] | block.raw[4 + k * 4] << 8 | block.raw[5 + k * 4] << 16 | block.raw[6 + k * 4] << 24) >>> 0);
    var pad = P.padById[id] || M.newPad(P, id), bpf = 2 * cv.ch;
    function fr(b) { return Math.max(0, Math.min(cv.frames, Math.floor((b - 512) / bpf))); }
    pad.name = block.name || id; pad.data = cv.wav; pad.sr = cv.sr; pad.ch = cv.ch; pad.frames = cv.frames;
    pad.start = w[1] ? fr(w[1]) : 0; pad.end = w[2] ? fr(w[2]) : cv.frames; if (!(pad.end > pad.start)) { pad.start = 0; pad.end = cv.frames; }
    pad.loopTop = w[11] ? fr(w[11]) : pad.start; pad.level = w[3] > 0 && w[3] <= 127 ? w[3] : 127;
    pad.gate = w[4] === 1; pad.loop = w[5] === 0x7FFFFFFF; M.spExtras(pad, w);
    var tn = M.pitchFromSp(w); pad.pitch = tn.pitch; pad.fine = tn.fine; pad.vinyl = tn.vinyl; pad.mute = w[7] <= 10 ? w[7] : 0;
    pad.pan = (w[18] >= 13 && w[18] <= 115) ? Math.max(-50, Math.min(50, w[18] - 64)) : 0; pad.spRaw = w.slice(0, 25);
    pad.wav = id + '_' + M.cleanName(pad.name) + '.wav'; pad.buf = null; pad.revBuf = null; pad.bufErr = null;
    M.tracks(P);
    return pad;
  };

  // ---------- editar en la SP (como la app de Roland): con el proyecto ACTUAL de la SP abierto en la app ----------
  V.follow.edit = V.follow.edit !== false;
  V.follow.project = V.follow.project !== false;
  /* Cambiar el nombre de un proyecto de la SP (n = 1…16). La SP solo renombra el proyecto que tiene abierto: si es otro, primero
     se cambia la SP a ese proyecto (quien llama lo avisa). Un hueco vacío no guarda nombre: se rechaza. */
  V.renameProject = async function (n, name) {
    var d = V.d; if (!V.connected()) throw new Error('La SP no está conectada.');
    var nm = asciiName(name, 31).trim(); if (!nm) throw new Error('Escribe un nombre (letras sin acentos, números, espacios; hasta 31).');
    if (V.slots && V.slots[n - 1]) throw new Error('El proyecto ' + n + ' está vacío: la SP solo guarda el nombre de un proyecto con algo dentro.');
    if (!V.st || V.st.project !== n - 1) await V.selectProject(n);
    await d.setProjectName(n - 1, nm);
    try { V.info = await d.projectInfo(n - 1); } catch (e) { }
    if (V.info && V.info.names) V.info.names[n - 1] = nm;
    var P = SPL.state && SPL.state.P;
    if (P && P.fromDevice && P.fromDevice.project === n) { if (P.spInfo) P.spInfo.name = nm; }
    SPL.step('Nombre del proyecto ' + n + ' en la SP: ' + nm);
    return nm;
  };
  V.asciiName = asciiName;
  /* Espacio libre en la SP (orden de archivo 0x18 de SparkyMK2, en KB; sin comprobar con la SP real) */
  V.freeSpace = async function () {
    if (!V.connected()) return null;
    var kb = await V.d.freeKb(); if (!(kb > 0)) return null;
    return kb > 1048576 ? (kb / 1048576).toFixed(1).replace('.', ',') + ' GB' : Math.round(kb / 1024) + ' MB';
  };
  V.liveTarget = function (P) {
    return !!(P && P.fromDevice && V.connected() && V.st && !V.restoring && V.follow.edit && V.st.project === P.fromDevice.project - 1);
  };
  function protectedPad(id) { var b = M.BANKS.indexOf(id[0]); return !!(V.info && V.info.protected && V.info.protected[b]); }
  var liveQ = Promise.resolve(), livePend = {}, liveTimers = {};
  function live(what, fn) {                       // una operación tras otra; los fallos se avisan pero no paran la app
    liveQ = liveQ.then(fn).then(function () { SPL.step('SP en vivo: ' + what); if (V.onLive) V.onLive(what, true); },
      function (e) { SPL.step('SP en vivo falló: ' + what + ': ' + (e.message || e)); SPL.toast('No se pudo guardar en la SP (' + what + '): ' + (e.message || e), 'warn'); if (V.onLive) V.onLive(what, false); });
    return liveQ;
  }
  V.liveIdle = function () { return liveQ; };
  function ratioOf(pad) { return 48000 / (pad.sr || 48000); }
  function paramsFor(pad, what) {
    var r = ratioOf(pad), all = V.padParams(pad, r, Math.round(pad.frames * r)), o = {};
    var map = { points: ['start', 'end', 'loopTop'], mode: ['gate', 'loop', 'flags', 'loopTop'], reverse: ['playMode'], env: ['attack', 'hold', 'release'], bus: ['bus'], level: ['level'],
      pan: ['balance'], mute: ['mute'], bpm: ['tempo'] };
    if (what === 'pitch' || what === 'fine') return V.toneParams(pad);
    (map[what] || []).forEach(function (k) { o[k] = all[k]; });
    return o;
  }
  /* Un cambio de un pad en la app → la SP. what: points, mode, reverse, level, pan, pitch, fine, mute, name, data (op: truncate, normalize, load, undo) */
  V.livePad = function (P, pad, what, op) {
    if (!V.liveTarget(P) || !pad) return;
    if (protectedPad(pad.id)) { SPL.toast('El banco ' + pad.id[0] + ' está protegido en la SP: el cambio queda solo en la app', 'warn'); return; }
    var d = V.d, idx = V.padIndex(pad.id);
    if (what === 'name') return live('nombre de ' + pad.id, function () { return d.setPadName(idx, pad.name); });
    if (what === 'data') {
      if (op === 'truncate') return live('recortar ' + pad.id, function () { return d.truncatePad(idx); });
      if (op === 'normalize') return live('normalizar ' + pad.id, function () { return d.normalizePad(idx); });
      return live('muestra de ' + pad.id, function () { return V.sendPad(pad); });
    }
    var prm = paramsFor(pad, what); if (!Object.keys(prm).length) return;
    livePend[pad.id] = Object.assign(livePend[pad.id] || {}, prm);
    clearTimeout(liveTimers[pad.id]);
    liveTimers[pad.id] = setTimeout(function () {
      var p2 = livePend[pad.id]; delete livePend[pad.id];
      live('ajustes de ' + pad.id, function () { return d.setPadParams(idx, p2); });
    }, 150);
  };
  V.liveClear = function (P, id) {
    if (!V.liveTarget(P) || protectedPad(id)) return;
    var d = V.d; return live('borrar ' + id, function () { return d.deletePad(V.padIndex(id)); });
  };
  V.liveMove = function (P, from, to, exchange) {
    if (!V.liveTarget(P)) return;
    if (protectedPad(from) || protectedPad(to)) { SPL.toast('Banco protegido en la SP: el movimiento queda solo en la app', 'warn'); return; }
    var d = V.d; return live('mover ' + from + ' → ' + to, function () { return d.movePad(V.padIndex(from), V.padIndex(to), exchange); });
  };
  /* Duplicar: la muestra se copia tal cual (el .SMP de la SP) y los ajustes del pad de la app */
  V.liveDuplicate = function (P, from, to) {
    if (!V.liveTarget(P) || protectedPad(to)) return;
    var d = V.d, src = P.padById[from], dst = P.padById[to];
    return live('duplicar ' + from + ' → ' + to, async function () {
      var smp = await d.readPad(V.padIndex(from));
      await d.importSmp(V.padIndex(to), smp, (dst && dst.name) || src.name || to, {});
      var r = ratioOf(dst || src);
      await d.setPadParams(V.padIndex(to), Object.assign(V.padParams(dst || src, r, Math.round((dst || src).frames * r)), V.toneParams(dst || src)));
    });
  };
  /* Tempo en la SP al momento: el del banco (parámetro 21 + banco) o, con TEMPO SEL = PROJECT, el del proyecto (0A) */
  V.liveTempo = function (P, bank, bpm) {
    if (!V.liveTarget(P) || !(bpm >= 40 && bpm <= 200)) return;
    var d = V.d, proj = P.tempo && P.tempo.sel === 'project';
    return live(proj ? 'tempo del proyecto' : 'tempo del banco ' + M.BANKS[bank], function () {
      return d.op(function () { return d.setParam(proj ? 0x0A : 0x21 + bank, 0xFFFF, Math.round(bpm * 100)); }).then(function () {
        if (!P.spInfo) return;
        if (proj) P.spInfo.project = bpm; else if (P.spInfo.tempos) P.spInfo.tempos[bank] = bpm;
      });
    });
  };
  V.liveTempoSel = function (P, sel) {
    if (!V.liveTarget(P)) return;
    var d = V.d; return live('TEMPO SEL', function () {
      return d.op(function () { return d.setParam(0x0B, 0xFFFF, sel === 'project' ? 1 : 0); }).then(function () { if (P.spInfo) P.spInfo.sel = sel; });
    });
  };
  /* El tempo cambiado en la propia SP (llega en el aviso 7D o al leer los ajustes) pasa a la app */
  V.onTempoFromSp = null;                          // lo pone la interfaz: function (cambios)
  V.tempoFromWords = function (P, words) {
    if (!P || !P.spInfo || !words || words.length < 22 || !V.liveTarget(P)) return null;
    var tb = [], any = false;
    for (var b = 0; b < 10; b++) { var raw = (words[12 + b] >>> 1) & 0xFFFF; if (raw) any = true; tb.push(raw / 100); }
    if (!any) return null;                         // aviso sin ajustes
    var pv = (words[0] & 0xFFFF) / 100, sel = ((words[0] >>> 16) & 1) ? 'project' : 'bank', T = M.ensureTempo(P), ch = [];
    for (b = 0; b < 10; b++) {
      if (!(tb[b] >= 20) || !P.spInfo.tempos || Math.abs((P.spInfo.tempos[b] || 0) - tb[b]) < 0.005) continue;
      P.spInfo.tempos[b] = tb[b]; T.banks[b] = tb[b]; ch.push('banco ' + M.BANKS[b] + ' ' + SPL.fmtBpm(tb[b]));
    }
    if (pv >= 20 && Math.abs((P.spInfo.project || 0) - pv) >= 0.005) { P.spInfo.project = pv; T.project = pv; ch.push('proyecto ' + SPL.fmtBpm(pv)); }
    if (P.spInfo.sel && P.spInfo.sel !== sel) { P.spInfo.sel = sel; T.sel = sel; ch.push('TEMPO SEL ' + (sel === 'project' ? 'PROJECT' : 'BANK')); }
    if (!ch.length) return null;
    M.syncTempos(P);
    SPL.step('Tempo cambiado en la SP: ' + ch.join(', '));
    if (V.onTempoFromSp) V.onTempoFromSp(ch);
    return ch;
  };

  /* ---------- guardar los patrones en la SP ----------
     No hay orden para escribir un patrón suelto: se hace como «Import to MKII» de la app de Roland (SparkyMK2 restore):
     copia de seguridad → borrar el proyecto actual → escribir todos sus archivos con los patrones nuevos → recargar.
     Si algo falla después de borrar, se vuelve a escribir la copia. */
  async function readProject(p1, prog) {
    var d = V.d, base = S4().projPath(p1), list = await d.walk(base), files = [], total = 0, done = 0;
    list.forEach(function (f) { total += f.size || 0; });
    for (var i = 0; i < list.length; i++) {
      var f = list[i], u = await d.readFile(f.path, function (a) { prog((done + a) / Math.max(1, total), 'Copia de seguridad: ' + f.path.split('/').pop()); });
      done += u.length; files.push([f.path.slice(base.length + 1), u]);
    }
    return files;
  }
  function orderFiles(files) {
    function rank(n) { return n === 'PADCONF.BIN' ? 0 : /^PICTURE\//.test(n) ? 1 : /\.CHN$/i.test(n) ? 2 : /^PTN\//.test(n) ? 3 : /^SMPL\//.test(n) ? 4 : 5; }
    return files.slice().sort(function (a, b) { return rank(a[0]) - rank(b[0]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); });
  }
  V.zipFiles = async function (files, folder) {
    var z = new JSZip(); files.forEach(function (f) { z.file(folder + '/' + f[0], f[1]); });
    return z.generateAsync({ type: 'blob', compression: 'STORE' });
  };
  /* Qué cambiaría: patrones editados/nuevos/borrados y tempos de banco */
  V.planSave = function (P) {
    var Q = SPL.sp, out = { write: [], remove: [], keep: [], tempos: {} };
    P.patterns.forEach(function (pat) { (Q.patEdited(pat) ? out.write : out.keep).push(pat.id); });
    (P.spPatIds || []).forEach(function (id) { if (!P.patterns.some(function (p) { return p.id === id; })) out.remove.push(id); });
    var T = M.ensureTempo(P), si = P.spInfo || {};
    for (var b = 0; b < 10; b++) {                 // los 10 tempos de banco (A y F, B y G… cada uno el suyo)
      var cur = si.tempos ? si.tempos[b] : null;
      if (cur == null || Math.abs(cur - T.banks[b]) > 0.005) out.tempos[b] = T.banks[b];
    }
    if (si.project == null || Math.abs(si.project - T.project) > 0.005) out.project = T.project;
    if ((si.sel || 'bank') !== T.sel) out.sel = T.sel;
    if (P.picturesEdited && P.pictures) out.pictures = true;          // pantallas editadas (26.12.77)
    return out;
  };
  /* Pantallas (26.12.77): PICTURE/*.bmp en la carpeta del proyecto ACTUAL de la SP (FB … FC), comprobando lo escrito.
     La SP las enseña al volver a cargar el proyecto. */
  V.writeScreens = async function (P, prog) {
    var d = V.d; if (!V.liveTarget(P)) throw new Error('Abre en la app el proyecto actual de la SP (por USB) para escribir sus pantallas');
    if (!P.pictures) throw new Error('El proyecto no tiene pantallas propias');
    var base = S4().projPath(P.fromDevice.project), files = SPL.screens.files(P.pictures);
    await liveQ; d.busy++;
    try {
      await d.op(function () { return d.fire([0xFB, 0x00, 0x00]); });
      try { for (var i = 0; i < files.length; i++) { if (prog) prog(i / files.length, files[i][0]); await d.writeFile(base + '/' + files[i][0], files[i][1]); } }
      finally { await d.op(function () { return d.fire([0xFC, 0x00, 0x00]); }).catch(function () { }); }
      P.picturesEdited = false; SPL.step('Pantallas escritas en el proyecto ' + P.fromDevice.project + ' de la SP');
    } finally { d.busy--; changed(); }
  };
  V.saveToSp = async function (P, prog, opts) {
    prog = prog || function () { }; opts = opts || {};
    var Q = SPL.sp, d = V.d;
    if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    if (!P.fromDevice) throw new Error('Este proyecto no se abrió desde la SP: ábrelo desde 🔌 SP-404 USB para poder guardarlo en ella');
    var p0 = P.fromDevice.project - 1, plan = V.planSave(P);
    V.restoring = true; d.busy++;
    var backup = null, erased = false;
    async function settled() {
      // ya está en la SP: lo guardado pasa a ser el punto de partida
      P.patterns.forEach(function (pat) { if (pat.sp || pat._ptn) { pat.sp = pat.sp || { file: Q.patFile(pat.id), extra: [] }; pat.sp.sig = Q.patSig(pat); pat.sp.ticks = Math.round(pat.beats * 480); pat.sp.tsNum = pat.tsNum; delete pat._ptn; } });
      P.spPatIds = P.patterns.map(function (p) { return p.id; });
      if (P.spInfo) {
        P.spInfo.tempos = P.spInfo.tempos || [];
        Object.keys(plan.tempos).forEach(function (b) { P.spInfo.tempos[b] = plan.tempos[b]; });
        if (plan.project != null) P.spInfo.project = plan.project;
        if (plan.sel) P.spInfo.sel = plan.sel;
      }
      V.st = await d.op(function () { return d.status(); });
      try { V.info = await d.projectInfo(p0); } catch (e) { }
    }
    function hex(a) { return (a || []).map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join(' '); }
    try {
      await liveQ;
      if (V.st.project !== p0) { prog(0, 'Cambiando la SP al proyecto ' + (p0 + 1) + '…'); V.expectProject = p0; V.st = await d.selectProject(p0); }
      prog(0.01, 'Copia de seguridad…');
      backup = await readProject(p0 + 1, function (f, t) { prog(0.02 + f * 0.38, t); });
      if (!backup.some(function (f) { return f[0] === 'PADCONF.BIN'; })) throw new Error('El proyecto de la SP no tiene PADCONF.BIN');
      var stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      var zipBlob = await V.zipFiles(backup, 'PROJECT_' + String(p0 + 1).padStart(2, '0'));
      try { await SPL.lib.put({ id: SPL.lib.newId(), kind: 'spbackup', name: 'Copia SP · proyecto ' + (p0 + 1) + ' · ' + stamp, blob: zipBlob, size: zipBlob.size, savedAt: Date.now(), project: p0 + 1 }); }
      catch (e) { SPL.step('No se pudo guardar la copia en la app: ' + e.message); }
      V.lastBackup = { project: p0, files: backup, blob: zipBlob };
      /* Rápido (26.12.26): como la app de Roland, solo los patrones cambiados, sin borrar el proyecto (ver D.importPatterns).
         Si la SP no lo acepta, se sigue con el método completo (borrar y volver a escribir). */
      if (opts.fast !== false) {
        try {
          prog(0.42, 'Guardando solo los patrones cambiados…');
          var bks = Object.keys(plan.tempos);
          for (var tb = 0; tb < bks.length; tb++) { var bb = Number(bks[tb]); await d.op(function () { return d.setParam(0x21 + bb, 0xFFFF, Math.round(plan.tempos[bb] * 100)); }); }
          if (plan.project != null) await d.op(function () { return d.setParam(0x0A, 0xFFFF, Math.round(plan.project * 100)); });
          if (plan.sel) await d.op(function () { return d.setParam(0x0B, 0xFFFF, plan.sel === 'project' ? 1 : 0); });
          var pf = [], notesF = 0, lostF = 0;
          P.patterns.forEach(function (pat) { if (!Q.patEdited(pat)) return; var rr = Q.patternToPtn(P, pat); pf.push([Q.patFile(pat.id), rr.bytes]); notesF += rr.notes; lostF += rr.lostExtra; pat._ptn = rr.bytes; });
          var res = await d.importPatterns(p0, pf, plan.remove.map(function (id) { return Q.patIndex(id); }),
            function (i, n, name) { prog(0.45 + 0.5 * i / Math.max(1, n), 'Escribiendo en la SP: ' + name + ' (' + (i + 1) + '/' + n + ')'); });
          SPL.step('SP: patrones guardados sin borrar el proyecto (respuesta ' + hex(res.reply) + '): ' + res.wrote + ' escrito(s), ' + res.removed + ' borrado(s)');
          for (var vi = 0; vi < Math.min(4, plan.write.length); vi++) {
            try { var sres = await d.patternStatus(Q.patIndex(plan.write[vi])); SPL.step('SP: estado del patrón ' + plan.write[vi] + ': ' + hex(Array.prototype.slice.call(sres, 0, 8))); } catch (e) { }
          }
          if (plan.pictures) {
            var pfiles = SPL.screens.files(P.pictures), pbase = S4().projPath(p0 + 1);
            await d.op(function () { return d.fire([0xFB, 0x00, 0x00]); });
            try { for (var qi = 0; qi < pfiles.length; qi++) await d.writeFile(pbase + '/' + pfiles[qi][0], pfiles[qi][1]); }
            finally { await d.op(function () { return d.fire([0xFC, 0x00, 0x00]); }).catch(function () { }); }
            P.picturesEdited = false; SPL.step('SP: pantallas escritas (' + pfiles.length + ')');
          }
          await settled();
          prog(1, 'Guardado en la SP');
          return { plan: plan, notes: notesF, lostExtra: lostF, files: pf.length, fast: true };
        } catch (ef) {
          P.patterns.forEach(function (pat) { delete pat._ptn; });
          SPL.step('SP: el guardado rápido no ha funcionado (' + (ef.message || ef) + '); se usa el método completo');
        }
      }
      // archivos nuevos
      var files = backup.filter(function (f) { return f[0] !== 'PADCONF.BIN' && !/^PTN\/PTN\d+\.BIN$/i.test(f[0]) && !(plan.pictures && /^PICTURE\//i.test(f[0])); });
      if (plan.pictures) SPL.screens.files(P.pictures).forEach(function (f) { files.push(f); });
      var byName = {}; backup.forEach(function (f) { byName[f[0].toUpperCase()] = f[1]; });
      // PADCONF tal como está AHORA en la SP (pads y ajustes leídos en vivo: lo editado en vivo puede no estar aún en la tarjeta)
      prog(0.4, 'Leyendo los pads de la SP…');
      var pc = byName['PADCONF.BIN'].slice(), dv = new DataView(pc.buffer);
      var lv = await d.livePads(), inf = await d.projectInfo(p0), v2 = pc[8] === 2, padsAt = v2 ? 0x80 : 0xA0, namesAt = v2 ? 0x6C00 : 0x6C20;
      for (var pi = 0; pi < 160; pi++) {
        for (var k = 0; k < 43; k++) if (padsAt + pi * 172 + k * 4 + 4 <= pc.length) dv.setUint32(padsAt + pi * 172 + k * 4, lv.words[pi][k] >>> 0, false);
        var nm = String(lv.names[pi] || '').trim(), old = '';
        for (var c0 = 0; c0 < 24 && pc[namesAt + pi * 24 + c0]; c0++) old += String.fromCharCode(pc[namesAt + pi * 24 + c0]);
        if (nm !== old.trim()) for (var c = 0; c < 24 && namesAt + pi * 24 + c < pc.length; c++) pc[namesAt + pi * 24 + c] = c < nm.length ? nm.charCodeAt(c) & 0x7F : 0;   // solo si cambió
      }
      if (inf && inf.words) for (var wi = 0; wi < 28; wi++) dv.setUint32(0x10 + wi * 4, inf.words[wi] >>> 0, false);
      Object.keys(plan.tempos).forEach(function (b) {
        var at = 0x40 + 4 * Number(b), w = dv.getUint32(at, false);
        dv.setUint32(at, ((w & ~0x1FFFE) | ((Math.round(plan.tempos[b] * 100) & 0xFFFF) << 1)) >>> 0, false);
      });
      if (plan.project != null || plan.sel) {      // palabra 0: tempo del proyecto (bits 0–15) y TEMPO SEL (bit 16)
        var w0 = dv.getUint32(0x10, false), pv = plan.project != null ? plan.project : (w0 & 0xFFFF) / 100, sv = plan.sel ? (plan.sel === 'project' ? 1 : 0) : (w0 >>> 16) & 1;
        dv.setUint32(0x10, ((w0 & ~0x1FFFF) | (Math.round(pv * 100) & 0xFFFF) | (sv << 16)) >>> 0, false);
      }
      files.unshift(['PADCONF.BIN', pc]);
      var notes = 0, lost = 0, kept = {};
      P.patterns.forEach(function (pat) {
        var fn = Q.patFile(pat.id); kept[fn.toUpperCase()] = 1;
        if (!Q.patEdited(pat) && byName[fn.toUpperCase()]) { files.push([fn, byName[fn.toUpperCase()]]); return; }
        var r = Q.patternToPtn(P, pat); files.push([fn, r.bytes]); notes += r.notes; lost += r.lostExtra;
        pat._ptn = r.bytes;
      });
      // patrones que hay en la SP y la app no cargó (creados en la máquina después): se conservan
      backup.forEach(function (f) {
        var u = f[0].toUpperCase();
        if (/^PTN\/PTN\d+\.BIN$/.test(u) && !kept[u]) {
          var id = M.BANKS[Math.floor((parseInt(u.replace(/\D/g, ''), 10) - 1) / 16)] + String((parseInt(u.replace(/\D/g, ''), 10) - 1) % 16 + 1).padStart(2, '0');
          if (plan.remove.indexOf(id) < 0) files.push([f[0], f[1]]);
        }
      });
      files = orderFiles(files);
      erased = true;
      await d.restoreProject(p0, files, function (i, n, name) { prog(0.4 + 0.58 * i / Math.max(1, n), 'Escribiendo en la SP: ' + name + ' (' + (i + 1) + '/' + n + ')'); });
      await settled();
      prog(1, 'Guardado en la SP');
      SPL.step('Proyecto ' + (p0 + 1) + ' guardado en la SP: ' + plan.write.length + ' patrón(es) escrito(s), ' + plan.remove.length + ' borrado(s)');
      return { plan: plan, notes: notes, lostExtra: lost, files: files.length };
    } catch (e) {
      if (erased && backup) {
        SPL.step('Falló al guardar en la SP (' + e.message + '): se vuelve a escribir la copia de seguridad');
        prog(0.5, 'Algo falló: restaurando la copia de seguridad en la SP…');
        try { await d.restoreProject(p0, orderFiles(backup), function (i, n, name) { prog(0.5 + 0.5 * i / n, 'Restaurando: ' + name); }); e.message += ' (se ha restaurado la copia de seguridad)'; }
        catch (e2) { e.message += ' — y no se pudo restaurar la copia (' + e2.message + '). La copia está en «Mis proyectos» → Copias de la SP.'; }
      }
      throw e;
    } finally { d.busy--; V.restoring = false; V.expectProject = null; changed(); }
  };
  /* Restaurar en el proyecto actual de la SP una copia (zip) hecha por la app */
  V.restoreBackup = async function (blob, prog) {
    var d = V.d; if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    var z = await JSZip.loadAsync(blob), files = [];
    var names = Object.keys(z.files).filter(function (n) { return !z.files[n].dir; });
    for (var i = 0; i < names.length; i++) files.push([names[i].replace(/^[^\/]*PROJECT_[^\/]*\//i, ''), await z.files[names[i]].async('uint8array')]);
    if (!files.some(function (f) { return f[0] === 'PADCONF.BIN'; })) throw new Error('La copia no tiene PADCONF.BIN');
    var p0 = V.st.project;
    V.restoring = true; d.busy++;
    try { await d.restoreProject(p0, orderFiles(files), function (i, n, name) { prog(i / n, 'Restaurando: ' + name); }); }
    finally { d.busy--; V.restoring = false; changed(); }
    return p0 + 1;
  };

  /* El proyecto de la SP a partir del modelo está en spfile.js (común con MPC-Head). */
  V.buildProjectFiles = function (P, name, prog) { return SPL.spfile.build(P, name, prog); };
  function asciiName(s, n) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').slice(0, n); }
  /* Un zip de la app (copia de la SP o carpeta PROJECT_xx comprimida) → archivos tal cual, relativos a la carpeta del proyecto */
  V.filesFromSpZip = async function (blobOrBuf) {
    var z = await JSZip.loadAsync(blobOrBuf), names = Object.keys(z.files).filter(function (n) { return !z.files[n].dir; });
    var pcName = names.filter(function (n) { return /(^|\/)PADCONF\.BIN$/i.test(n); })[0];
    if (!pcName) return null;
    var pre = pcName.slice(0, pcName.length - 'PADCONF.BIN'.length), out = [];
    for (var i = 0; i < names.length; i++) {
      var n = names[i]; if (n.indexOf(pre) !== 0) continue;
      var rel = n.slice(pre.length); if (!/^(PADCONF\.BIN|PICTURE\/[^\/]+|PTN\/[^\/]+|SMPL\/[^\/]+)$/i.test(rel)) continue;
      out.push([rel.replace(/^(picture|ptn|smpl)\//i, function (m) { return m.toUpperCase(); }), await z.files[n].async('uint8array')]);
    }
    return orderFiles(out);
  };
  /* ¿Qué proyectos de la SP están vacíos? (sin PADCONF.BIN) */
  V.projectSlots = async function () {
    var d = V.d, out = [];
    for (var i = 1; i <= 16; i++) { var st = await d.exists(S4().projPath(i) + '/PADCONF.BIN'); out.push(!st); }
    return out;
  };
  /* Enviar un proyecto (archivos ya preparados) al hueco n (1–16) de la SP. Si no está vacío, antes se hace copia de seguridad.
     La SP se queda en ese proyecto. */
  V.sendProjectTo = async function (n, files, prog, opts) {
    prog = prog || function () { }; opts = opts || {};
    var d = V.d; if (!V.connected()) throw new Error('La SP-404MK2 no está conectada');
    if (!files.some(function (f) { return f[0] === 'PADCONF.BIN'; })) throw new Error('Falta PADCONF.BIN');
    V.restoring = true; d.busy++;
    var backup = null, erased = false;
    try {
      await liveQ;
      if (!V.st || V.st.project !== n - 1) { prog(0, 'Cambiando la SP al proyecto ' + n + '…'); V.expectProject = n - 1; V.st = await d.selectProject(n - 1); }
      var empty = !(await d.exists(S4().projPath(n) + '/PADCONF.BIN'));
      if (!empty) {
        backup = opts.backup || await readProject(n, function (f, t) { prog(f * 0.4, t); });
        var zb = await V.zipFiles(backup, 'PROJECT_' + String(n).padStart(2, '0'));
        try { await SPL.lib.put({ id: SPL.lib.newId(), kind: 'spbackup', name: 'Copia SP · proyecto ' + n + ' · ' + new Date().toISOString().slice(0, 16).replace('T', ' '), blob: zb, size: zb.size, savedAt: Date.now(), project: n }); }
        catch (e) { SPL.step('No se pudo guardar la copia en la app: ' + e.message); }
      }
      erased = true;
      var t0 = empty ? 0 : 0.4;
      await d.restoreProject(n - 1, files, function (i, k, name) { prog(t0 + (0.98 - t0) * i / Math.max(1, k), 'Escribiendo en la SP: ' + name + ' (' + (i + 1) + '/' + k + ')'); });
      V.st = await d.op(function () { return d.status(); });
      await refreshInfo();
      prog(1, 'Proyecto enviado a la SP (' + n + ')');
      SPL.step('Proyecto enviado al hueco ' + n + ' de la SP (' + files.length + ' archivos' + (empty ? ', estaba vacío' : ', copia de seguridad hecha') + ')');
      return { empty: empty, files: files.length };
    } catch (e) {
      if (erased && backup) {
        prog(0.5, 'Algo falló: restaurando la copia de seguridad en la SP…');
        try { await d.restoreProject(n - 1, orderFiles(backup), function (i, k, name) { prog(0.5 + 0.5 * i / k, 'Restaurando: ' + name); }); e.message += ' (se ha restaurado la copia de seguridad)'; }
        catch (e2) { e.message += ' — y no se pudo restaurar la copia (' + e2.message + '). La copia está en «Mis proyectos».'; }
      }
      throw e;
    } finally { d.busy--; V.restoring = false; V.expectProject = null; changed(); }
  };
  /* ---- analizar antes de escribir (26.12.77, idea de SP Architect) ----
     Compara el proyecto de la app con el que hay en un hueco de la SP, banco a banco, y los combina:
       replace  = sustituir todo (como siempre)
       merge    = mezclar: los pads de la app pisan a los de la SP donde chocan; el resto de la SP se queda
       keep     = conservar lo de la SP: los pads de la app solo van donde la SP está vacía (los que chocan no van)
       shift    = desplazar: nada se pisa; los pads de la app que chocan van a pads libres de la SP (con sus notas)
     Los patrones de la SP se quedan; los de la app van a su sitio si está libre (con «mezclar», lo pisan) o al primer hueco libre.
     Los archivos que la app no conoce de esa carpeta se vuelven a escribir tal cual (nunca se borran). */
  V.readSlot = async function (n, prog) {
    var raw = await readProject(n, prog || function () { });
    var src = SPL.sp.makeSource(raw.map(function (f) { return { path: f[0], read: function () { return Promise.resolve(f[1]); } }; }));
    if (!src) throw new Error('El proyecto ' + n + ' de la SP no tiene PADCONF.BIN');
    var P2 = await SPL.sp.decode(src, { name: 'PROJECT_' + n }); M.fitMachine(P2);
    return { P: P2, raw: raw };
  };
  V.analyzeSlot = function (A, B) {
    var out = [];
    M.BANKS.forEach(function (b) {
      var r = { bank: b, app: 0, sp: 0, clash: 0, free: 0 };
      for (var i = 0; i < 16; i++) { var id = SPL.padLabel(b, i), a = M.hasSound(A.padById[id]), s = M.hasSound(B.padById[id]); if (a) r.app++; if (s) r.sp++; if (a && s) r.clash++; if (!s) r.free++; }
      out.push(r);
    });
    return out;
  };
  V.mergeProjects = function (B, A, mode) {
    var KEYS = Object.keys(M.newPad({ pads: [], padById: {} }, 'A01')).filter(function (k) { return ['id', 'bank', 'index', 'buf', 'revBuf', 'ppBuf'].indexOf(k) < 0; }).concat(['spRaw', 'color', 'stretch', 'bpm', 'key', 'group', 'data', 'wav']);
    var P = { v: 2, name: B.name, origin: 'SP-404MK2', padOrder: B.padOrder, pads: [], padById: {}, patterns: [], tracks: [], warnings: [], tempo: JSON.parse(JSON.stringify(M.ensureTempo(B))) };
    function put(src, id) { var p = P.padById[id] || M.newPad(P, id); KEYS.forEach(function (k) { if (src[k] !== undefined) p[k] = src[k]; }); p.buf = null; p.revBuf = null; return p; }
    B.pads.filter(M.hasSound).forEach(function (p) { put(p, p.id); });
    var map = {}, lost = [], moved = [];
    var freeList = []; M.BANKS.forEach(function (b) { for (var i = 0; i < 16; i++) { var id = SPL.padLabel(b, i); if (!M.hasSound(B.padById[id]) && !M.hasSound(A.padById[id])) freeList.push(id); } });
    A.pads.filter(M.hasSound).forEach(function (p) {
      var clash = M.hasSound(P.padById[p.id]) && M.hasSound(B.padById[p.id]);
      if (!clash || mode === 'merge') { put(p, p.id); map[p.id] = p.id; return; }
      if (mode === 'keep') { lost.push(p.id); return; }
      var to = freeList.shift(); if (!to) { lost.push(p.id); return; }
      put(p, to); map[p.id] = to; moved.push(p.id + '→' + to);
    });
    B.patterns.forEach(function (pt) { P.patterns.push(JSON.parse(JSON.stringify({ id: pt.id, bpm: pt.bpm, tsNum: pt.tsNum, tsDen: pt.tsDen, beats: pt.beats, clips: pt.clips }))); });
    function freePat() { for (var k = 0; k < 160; k++) { var id = SPL.padLabel(M.BANKS[Math.floor(k / 16)], k % 16); if (!P.patterns.some(function (x) { return x.id === id; })) return id; } return null; }
    var patMoved = [], patLost = 0;
    A.patterns.forEach(function (pt) {
      if (!SPL.edit.countNotes(pt)) return;
      var has = P.patterns.filter(function (x) { return x.id === pt.id; })[0], id = pt.id;
      if (has && mode === 'merge') P.patterns.splice(P.patterns.indexOf(has), 1);
      else if (has) { id = freePat(); if (!id) { patLost++; return; } patMoved.push(pt.id + '→' + id); }
      var np = { id: id, bpm: pt.bpm, tsNum: pt.tsNum, tsDen: pt.tsDen, beats: pt.beats, clips: {} };
      Object.keys(pt.clips).forEach(function (k) {
        if (k.length === 1) pt.clips[k].forEach(function (n) {
          var i = M.padIndexFromNote(n.k), from = i >= 0 ? SPL.padLabel(k, i) : null, to = from && map[from]; if (!to) return;
          (np.clips[to[0]] = np.clips[to[0]] || []).push(Object.assign({}, n, { k: M.padNote(Number(to.slice(1)) - 1) }));
        });
        else if (map[k]) np.clips[map[k]] = pt.clips[k].map(function (n) { return Object.assign({}, n); });
      });
      P.patterns.push(np);
    });
    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    if (!P.patterns.length) M.newPattern(P, 'A01', null);
    P.pictures = (mode === 'merge' && A.pictures) ? A.pictures : (B.pictures || A.pictures || null);
    M.syncTempos(P); M.tracks(P);
    return { P: P, lost: lost, moved: moved, patMoved: patMoved, patLost: patLost };
  };
  /* Tras enviar el proyecto abierto en la app, la app queda enlazada a ese hueco (editar en la SP y guardar patrones) */
  V.linkSent = function (P, n, built) {
    var Q = SPL.sp;
    P.fromDevice = { project: n };
    P.patterns.forEach(function (pat) { pat.sp = { file: Q.patFile(pat.id), ticks: Math.round(pat.beats * 480), tsNum: pat.tsNum, tsCode: Q.TS_CODE[pat.tsNum] || 0, extra: (pat.sp && pat.sp.ticks === Math.round(pat.beats * 480) && pat.sp.extra) || [], sig: Q.patSig(pat) }; });
    P.spPatIds = P.patterns.map(function (p) { return p.id; });
    P.spInfo = P.spInfo || {}; P.spInfo.tempos = built && built.tempos ? built.tempos.slice(0, 10) : (P.spInfo.tempos || []);
    if (P.tempo) { P.spInfo.project = P.tempo.project; P.spInfo.sel = P.tempo.sel; }
    changed();
  };

  // ---------- ventana «SP-404MK2 por USB» ----------
  /* opts.send = { kind: 'app'|'splive'|'live'|'spbackup', P|rec, label }: la ventana se abre para elegir el hueco de la SP al que se envía */
  V.dialog = function (ui, opts) {
    opts = opts || {};
    var sendSrc = opts.send || null;
    var wrap = el('div', 'devbox'), m;
    var head = el('div', 'devhead'), body = el('div');
    wrap.appendChild(head); wrap.appendChild(body);
    var tab = 'proj', vol = 'int', path = '', prog = el('div', 'progress'), bar = el('div'), msg = el('p', 'note');
    prog.appendChild(bar); prog.hidden = true;
    function busy(f, t) { prog.hidden = f == null; bar.style.width = Math.round((f || 0) * 100) + '%'; if (t != null) msg.textContent = t; }
    function paintHead() {
      head.innerHTML = '';
      var av = V.available();
      if (!V.connected()) {
        head.appendChild(el('p', null, av ? 'Conecta la SP-404MK2 con un cable USB de datos, enciéndela y pulsa «Conectar». Cierra antes la app de Roland si está abierta.'
          : 'Este navegador no puede usar el USB. Usa la app SampledHead de Android, el programa SampledHead de Windows/Mac, o Chrome/Edge en el ordenador.'));
        var b = el('button', 'primary', '🔌 Conectar'); b.disabled = !av;
        b.onclick = async function () { b.disabled = true; busy(0.05, 'Conectando…'); try { await V.connect(); busy(null, ''); paint(); } catch (e) { busy(null, ''); msg.textContent = e.message || String(e); b.disabled = false; SPL.step('USB: ' + (e.message || e)); } };
        head.appendChild(b);
        return;
      }
      var st = V.st || {}, nm = V.info && V.info.names ? V.info.names[st.project] : '';
      var p = el('div', 'devstat');
      p.appendChild(el('b', null, 'SP-404MK2 conectada'));
      p.appendChild(el('small', null, ' · proyecto actual ' + ((st.project | 0) + 1) + (nm ? ' «' + nm + '»' : '') + ' · ' + V.kind));
      head.appendChild(p);
      if (sendSrc) { tab = 'proj'; return; }      // al enviar: solo los huecos («Ver todo» vuelve a la ventana completa)
      var tabs = el('div', 'seg');
      [['proj', 'Proyectos'], ['files', 'Archivos']].forEach(function (t) { var b = el('button', tab === t[0] ? 'on' : '', t[1]); b.onclick = function () { tab = t[0]; paint(); }; tabs.appendChild(b); });
      head.appendChild(tabs);
      var fw = el('div', 'devfollow');
      [['on', 'Seguir a la SP: el pad que tocas en la SP se elige aquí'], ['sound', 'Que suene también en la app'],
       ['project', 'Cambiar de proyecto a la vez en la SP y en la app'], ['edit', 'Editar en la SP: los cambios de los pads se guardan al momento en la SP']].forEach(function (o) {
        var l = el('label', 'chk'), c = el('input'); c.type = 'checkbox'; c.checked = !!V.follow[o[0]];
        c.onchange = function () { V.follow[o[0]] = c.checked; V.saveFollow(); };
        l.appendChild(c); l.appendChild(document.createTextNode(' ' + o[1])); fw.appendChild(l);
      });
      head.appendChild(fw);
      var lv = el('div', 'devlive'); lv.textContent = V.liveText(); fl.live = lv; head.appendChild(lv);
      var dc = el('button', 'small', 'Desconectar'); dc.onclick = async function () { await V.disconnect(); paint(); };
      head.appendChild(dc);
    }
    function paintProjects() {
      var names = (V.info && V.info.names) || [], cur = V.st ? V.st.project : -1;
      if (sendSrc) {
        var sb = el('div', 'sendbanner');
        sb.appendChild(el('b', null, '⬆ Enviar ' + sendSrc.label + ' a la SP'));
        sb.appendChild(el('small', null, 'Elige un hueco: los vacíos están marcados. Si eliges uno con proyecto, te avisa y hace una copia de seguridad antes de sustituirlo.'));
        var cx = el('button', 'small', 'Ver todo'); cx.onclick = function () { sendSrc = null; paint(); }; sb.appendChild(cx);
        body.appendChild(sb);
      }
      var list = el('div', 'projlist' + (sendSrc ? ' sending' : ''));
      for (var i = 0; i < 16; i++) (function (i) {
        var it = el('div', 'projitem' + (i === cur ? ' cur' : '')), meta = el('div', 'meta');
        meta.appendChild(el('b', null, (i + 1) + ' · ' + (names[i] || 'PROJECT_' + (i + 1))));
        meta.appendChild(el('small', null, sendSrc ? (i === cur ? 'Abierto ahora en la SP · se sustituiría (con copia antes)' : 'Con proyecto · se sustituiría (con copia antes)') : i === cur ? 'Proyecto abierto ahora en la SP (se leen los pads en vivo)' : 'Se lee de la memoria de la SP'));
        it.appendChild(meta);
        var op = el('button', 'primary', 'Abrir en la app');
        op.onclick = async function () {
          if (ui && ui.confirmDiscard && !ui.confirmDiscard()) return;
          op.disabled = true; busy(0, 'Abriendo el proyecto ' + (i + 1) + '…');
          try {
            if (V.follow.project && i !== cur) { busy(0, 'Cambiando la SP al proyecto ' + (i + 1) + '…'); await V.selectProject(i + 1); }
            var P = await V.openProject(i + 1, busy); busy(null, ''); m.close(); await ui.loadProject(P); }
          catch (e) { busy(null, ''); msg.textContent = e.message || String(e); SPL.fail(e, 'abrir proyecto de la SP por USB'); }
          op.disabled = false;
        };
        var bk = el('button', null, 'Copia (zip)');
        bk.onclick = async function () {
          bk.disabled = true; busy(0, 'Copiando…');
          try { var bl = await V.backupFolder(S4().projPath(i + 1), function (f, t) { busy(f, 'Copiando ' + t + '…'); }); SPL.downloadBlob(bl, 'SP404MK2_PROJECT_' + String(i + 1).padStart(2, '0') + '.zip'); busy(null, 'Copia descargada.'); }
          catch (e) { busy(null, ''); msg.textContent = e.message || String(e); }
          bk.disabled = false;
        };
        var rnb = el('button', 'rn', '✎ Nombre'); rnb.title = 'Cambiar el nombre de este proyecto en la SP';
        rnb.onclick = async function () {
          var old = names[i] || ('PROJECT_' + (i + 1));
          var nn = await ui.ask(i === cur ? 'Nuevo nombre del proyecto ' + (i + 1) + ' (hasta 31 letras sin acentos)' : 'La SP solo cambia el nombre del proyecto que tiene abierto: se cambiará la SP al proyecto ' + (i + 1) + '. Nuevo nombre (hasta 31 letras sin acentos)', old);
          if (!nn || nn.trim() === old) return;
          rnb.disabled = true; busy(0, 'Cambiando el nombre…');
          try { var got = await V.renameProject(i + 1, nn); busy(null, ''); SPL.toast('Proyecto ' + (i + 1) + ' de la SP: «' + got + '»', 'ok'); if (ui.onSpRenamed) ui.onSpRenamed(i + 1, got); paint(); }
          catch (e) { busy(null, ''); msg.textContent = e.message || String(e); rnb.disabled = false; }
        };
        var se = el('button', sendSrc ? 'primary send' : 'send', '⬆ Enviar aquí'); se.title = 'Enviar a este hueco de la SP un proyecto de la app (o una copia)';
        se.onclick = function () { if (sendSrc) confirmSend(i + 1, names[i] || ('PROJECT_' + (i + 1)), sendSrc); else sendHere(i + 1, names[i] || ('PROJECT_' + (i + 1))); };
        if (sendSrc) { it.appendChild(se); list.appendChild(it); return; }   // al enviar, solo «Enviar aquí»
        it.appendChild(op); it.appendChild(bk); it.appendChild(rnb); it.appendChild(se); list.appendChild(it);
      })(i);
      body.appendChild(list);
      // huecos vacíos (sin PADCONF.BIN)
      V.projectSlots().then(function (sl) {
        V.slots = sl;
        Array.prototype.forEach.call(list.children, function (it, i) {
          if (!sl[i]) return;
          it.classList.add('empty');
          var sm = it.querySelector('.meta small'); if (sm) sm.textContent = 'Vacío: puedes enviarle un proyecto de la app';
          if (sendSrc) { var ss = it.querySelector('.meta small'); if (ss) ss.textContent = 'Vacío'; return; }
          var ob = it.querySelector('button.primary'); if (ob) ob.disabled = true;
          var cb = it.querySelectorAll('button')[1]; if (cb) cb.disabled = true;
          var rb = it.querySelector('button.rn'); if (rb) { rb.disabled = true; rb.title = 'Vacío: la SP no guarda nombre sin nada dentro'; }
        });
      }).catch(function () { });
      if (sendSrc) return;
      body.appendChild(el('p', 'note', 'La copia (zip) guarda la carpeta del proyecto tal cual (PADCONF.BIN, PTN, SMPL, PICTURE): se puede abrir en la app y sirve de respaldo.'));
      // copias de seguridad hechas al guardar en la SP: restaurar en el proyecto actual
      var bx = el('div', 'devbackups'); body.appendChild(bx);
      SPL.lib.list().then(function (recs) {
        recs = (recs || []).filter(function (r) { return r.kind === 'spbackup'; }).sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); }).slice(0, 8);
        if (!recs.length) return;
        bx.appendChild(el('h4', null, 'Copias de seguridad (se hacen solas al guardar en la SP)'));
        recs.forEach(function (r) {
          var it = el('div', 'projitem'), meta = el('div', 'meta');
          meta.appendChild(el('b', null, r.name)); meta.appendChild(el('small', null, fmtSize(r.size)));
          it.appendChild(meta);
          var dl = el('button', null, '⬇ Zip'); dl.onclick = function () { SPL.downloadBlob(r.blob, r.name.replace(/[^\w\- ]+/g, '_') + '.zip'); };
          var rs = el('button', 'danger', 'Restaurar'), armed = false;
          rs.onclick = async function () {
            if (!armed) { armed = true; rs.textContent = '¿Seguro? Borra el proyecto ' + ((V.st.project | 0) + 1) + ' de la SP'; setTimeout(function () { armed = false; rs.textContent = 'Restaurar'; }, 4000); return; }
            rs.disabled = true;
            try { var n = await V.restoreBackup(r.blob, function (f, t) { busy(f, t); }); busy(null, 'Copia restaurada en el proyecto ' + n + ' de la SP.'); }
            catch (e) { busy(null, ''); msg.textContent = e.message || String(e); SPL.fail(e, 'restaurar copia en la SP'); }
            rs.disabled = false;
          };
          it.appendChild(dl); it.appendChild(rs); bx.appendChild(it);
        });
      }).catch(function () { });
    }
    /* ---- enviar un proyecto de la app (o una copia) a un hueco de la SP ---- */
    function overlay(title, bodyEl, buttons) {
      var ov = el('div', 'modal ask'), bx = el('div', 'modal-box'), ft = el('div', 'modal-foot');
      bx.appendChild(el('h2', null, title)); bx.appendChild(bodyEl);
      function close() { ov.remove(); }
      (buttons || []).forEach(function (b) { var bt = el('button', b.cls || '', b.label); bt.onclick = function () { if (b.onClick) b.onClick(close, bt); else close(); }; ft.appendChild(bt); });
      bx.appendChild(ft); ov.appendChild(bx); document.body.appendChild(ov);
      ov.onclick = function (e) { if (e.target === ov) close(); };
      return close;
    }
    async function sourceFiles(src, prog) {      // → { files, P (si se ha generado desde un proyecto de la app), built, label }
      var P = null;
      if (src.kind === 'app') P = src.P;
      else if (src.kind === 'spbackup') { var f0 = await V.filesFromSpZip(src.rec.blob); if (!f0) throw new Error('La copia no tiene PADCONF.BIN'); return { files: f0, label: src.label }; }
      else if (src.kind === 'splive') { P = await M.fromZip(await JSZip.loadAsync(await src.rec.blob.arrayBuffer())); P.libName = src.rec.name; }
      else if (src.kind === 'live') { P = await SPL.live.importZip(await src.rec.blob.arrayBuffer(), src.rec.name + '.zip'); P.libName = src.rec.name; }
      else if (src.kind === 'file') {
        var buf = await src.file.arrayBuffer(), f1 = await V.filesFromSpZip(buf).catch(function () { return null; });
        if (f1) return { files: f1, label: src.label };
        var z = await JSZip.loadAsync(buf);
        P = M.isNativeZip(z) ? await M.fromZip(z) : await SPL.live.importZip(buf, src.file.name);
      }
      if (!P) throw new Error('No se ha podido leer el proyecto');
      prog(0, 'Preparando el proyecto para la SP…');
      var built = await V.buildProjectFiles(P, P.libName || (P.spInfo && P.spInfo.name) || P.name, function (f, t) { prog(f * 0.2, t); });
      return { files: built.files, P: P, built: built, label: src.label };
    }
    function sendHere(n, slotName) {
      var w = el('div'), lst = el('div', 'projlist'), AP = SPL.state && SPL.state.P;
      w.appendChild(el('p', 'note', 'Elige qué enviar al proyecto ' + n + ' de la SP:'));
      w.appendChild(lst);
      var close;
      function pick(src) { close(); confirmSend(n, slotName, src); }
      function item(title, sub, src) {
        var it = el('div', 'projitem'), mt = el('div', 'meta'); mt.appendChild(el('b', null, title)); if (sub) mt.appendChild(el('small', null, sub));
        var b = el('button', 'primary', 'Elegir'); b.onclick = function () { pick(src); }; it.appendChild(mt); it.appendChild(b); lst.appendChild(it);
      }
      var apn = AP ? (AP.libName || (AP.spInfo && AP.spInfo.name) || AP.name) : '';
      if (AP) item('El proyecto abierto en la app', '«' + apn + '» · ' + AP.pads.filter(M.hasSound).length + ' pad(s) · ' + AP.patterns.length + ' patrón(es)', { kind: 'app', P: AP, label: '«' + apn + '»' });
      var fi = el('input'); fi.type = 'file'; fi.accept = '.zip,.splive'; fi.hidden = true; w.appendChild(fi);
      fi.onchange = function () { if (fi.files[0]) pick({ kind: 'file', file: fi.files[0], label: '«' + fi.files[0].name + '»' }); };
      item('Un archivo del dispositivo…', 'Zip de un proyecto de la SP (copia), .splive o zip de Ableton hecho con la app', null);
      lst.lastChild.querySelector('button').onclick = function () { fi.click(); };
      SPL.lib.list().then(function (recs) {
        (recs || []).sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); }).forEach(function (r) {
          var k = r.kind === 'spbackup' ? 'spbackup' : r.kind === 'splive' ? 'splive' : 'live';
          item(r.name, k === 'spbackup' ? 'Copia de un proyecto de la SP (se envía tal cual)' : 'Guardado en «Mis proyectos»', { kind: k, rec: r, label: '«' + r.name + '»' });
        });
      }).catch(function () { });
      close = overlay('Enviar al proyecto ' + n + ' de la SP', w, [{ label: 'Cancelar' }]);
    }
    function confirmSend(n, slotName, src) {
      var empty = V.slots ? V.slots[n - 1] : null, w = el('div');
      if (empty) w.appendChild(el('p', null, 'Se enviará ' + src.label + ' al proyecto ' + n + ' de la SP, que está vacío.'));
      else {
        w.appendChild(el('p', 'warnbox', '⚠ El proyecto ' + n + ' de la SP («' + slotName + '») NO está vacío: se BORRARÁ y se sustituirá por ' + src.label + '.'));
        w.appendChild(el('p', 'note', 'Antes se hace una copia de seguridad del proyecto ' + n + ' (queda en «Mis proyectos» y aquí, en Copias de seguridad). Si algo falla, se vuelve a escribir la copia.'));
      }
      w.appendChild(el('p', 'note', 'La SP pasará a ese proyecto. No la apagues ni quites el cable hasta que termine (las muestras van a unos 2 MB por segundo).'));
      var armed = !!empty;
      if (!empty && src.kind !== 'spbackup') {
        var an = el('button', 'an-btn', '🔍 Analizar y combinar…'); an.title = 'Ver pads usados, libres y choques banco a banco, y elegir cómo combinarlo con lo que ya hay en la SP';
        an.onclick = function () { closeC(); analyzeSend(n, slotName, src); }; w.appendChild(an);
      }
      var closeC = overlay(empty ? 'Enviar a la SP' : 'Sustituir un proyecto de la SP', w, [{ label: 'Cancelar' }, { label: empty ? '⬆ Enviar' : 'Sustituir el proyecto ' + n, cls: empty ? 'primary' : 'danger', onClick: async function (close, bt) {
        if (!armed) { armed = true; bt.textContent = '¿Seguro? Toca otra vez para borrar el ' + n; return; }
        close();
        busy(0.01, 'Preparando…');
        try {
          var s = await sourceFiles(src, busy);
          var r = await V.sendProjectTo(n, s.files, function (f, t) { busy(0.2 + f * 0.8, t); });
          if (s.P && src.kind === 'app') { V.linkSent(s.P, n, s.built); if (ui && ui.fullRefresh) ui.fullRefresh(); }
          busy(null, src.label + ' enviado al proyecto ' + n + ' de la SP' + (r.empty ? '.' : ' (antes se hizo una copia de seguridad).') + (s.built && s.built.lostExtra ? ' Ojo: ' + s.built.lostExtra + ' evento(s) de Roll no se conservaron.' : ''));
          SPL.toast(src.label + ' → proyecto ' + n + ' de la SP', 'ok');
          paint();
        } catch (e) { busy(null, ''); msg.textContent = e.message || String(e); SPL.fail(e, 'enviar un proyecto a la SP'); }
      } }]);
    }
    async function sourceModel(src) {
      if (src.kind === 'app') return src.P;
      if (src.kind === 'splive') { var P = await M.fromZip(await JSZip.loadAsync(await src.rec.blob.arrayBuffer())); M.fitMachine(P); return P; }
      if (src.kind === 'live') return await SPL.live.importZip(await src.rec.blob.arrayBuffer(), src.rec.name + '.zip');
      if (src.kind === 'file') { var buf = await src.file.arrayBuffer(), z = await JSZip.loadAsync(buf); if (z.file('project.json')) { var P1 = await M.fromZip(z); M.fitMachine(P1); return P1; } var s = SPL.sp.makeSource(Object.keys(z.files).filter(function (k) { return !z.files[k].dir; }).map(function (k) { return { path: k, read: function () { return z.files[k].async('uint8array'); } }; })); if (s) return await SPL.sp.decode(s, {}); return await SPL.live.importZip(buf, src.file.name); }
      throw new Error('No se puede analizar este origen');
    }
    async function analyzeSend(n, slotName, src) {
      busy(0.01, 'Leyendo el proyecto ' + n + ' de la SP…');
      var slot, A;
      try { slot = await V.readSlot(n, function (f, t) { busy(f * 0.9, t); }); A = await sourceModel(src); busy(null, ''); }
      catch (e) { busy(null, ''); msg.textContent = e.message || String(e); SPL.fail(e, 'analizar el proyecto de la SP'); return; }
      var rows = V.analyzeSlot(A, slot.P), w = el('div'), mode = 'shift';
      var tb = el('table', 'an-table'), hd = el('tr'); ['Banco', 'En la app', 'En la SP', 'Libres en la SP', 'Choques'].forEach(function (h) { hd.appendChild(el('th', null, h)); }); tb.appendChild(hd);
      rows.forEach(function (r) { if (!r.app && !r.sp) return; var tr = el('tr', r.clash ? 'clash' : ''); [r.bank, r.app, r.sp, r.free, r.clash || '—'].forEach(function (v) { tr.appendChild(el('td', null, String(v))); }); tb.appendChild(tr); });
      w.appendChild(el('p', 'note', src.label + ' frente al proyecto ' + n + ' de la SP («' + slotName + '»): ' + A.pads.filter(M.hasSound).length + ' pads en la app, ' + slot.P.pads.filter(M.hasSound).length + ' en la SP, ' + A.patterns.length + ' y ' + slot.P.patterns.length + ' patrones.'));
      w.appendChild(tb);
      var unk = slot.raw.filter(function (f) { return !/^(PADCONF\.BIN|PICTURE\/[^\/]+|PTN\/[^\/]+|SMPL\/[^\/]+)$/i.test(f[0]); });
      if (unk.length) w.appendChild(el('p', 'note', unk.length + ' archivo(s) que la app no conoce en esa carpeta: se vuelven a escribir tal cual (' + unk.slice(0, 4).map(function (f) { return f[0]; }).join(', ') + (unk.length > 4 ? '…' : '') + ').'));
      var opts = [['shift', 'Desplazar', 'Nada se pisa: los pads de la app que chocan van a pads libres de la SP (con sus notas).'],
        ['keep', 'Conservar lo de la SP', 'Los pads de la app solo van donde la SP está vacía; los que chocan no se envían.'],
        ['merge', 'Mezclar (manda la app)', 'Los pads y patrones de la app sustituyen a los de la SP donde chocan; lo demás de la SP se queda.'],
        ['replace', 'Sustituir todo', 'Como siempre: el proyecto de la SP se borra y se pone el de la app.']];
      var box = el('div', 'an-opts'), nt = el('p', 'note');
      opts.forEach(function (o) { var l = el('label', 'chk'), r = el('input'); r.type = 'radio'; r.name = 'an-mode'; r.value = o[0]; r.checked = o[0] === mode; r.onchange = function () { mode = o[0]; up(); }; l.appendChild(r); l.appendChild(document.createTextNode(' ' + o[1] + ' — ' + o[2])); box.appendChild(l); });
      w.appendChild(box); w.appendChild(nt);
      function up() {
        if (mode === 'replace') { nt.textContent = 'Se borra el proyecto ' + n + ' de la SP y se escribe el de la app.'; return; }
        var m = V.mergeProjects(slot.P, A, mode);
        nt.textContent = 'Resultado: ' + m.P.pads.filter(M.hasSound).length + ' pads y ' + m.P.patterns.length + ' patrones.' + (m.moved.length ? ' Se desplazan: ' + m.moved.slice(0, 8).join(', ') + (m.moved.length > 8 ? '…' : '') + '.' : '') + (m.lost.length ? ' No se envían (sin sitio o por conservar los de la SP): ' + m.lost.slice(0, 8).join(', ') + (m.lost.length > 8 ? '…' : '') + '.' : '') + (m.patMoved.length ? ' Patrones a otro sitio: ' + m.patMoved.join(', ') + '.' : '') + (m.patLost ? ' ' + m.patLost + ' patrón(es) no caben.' : '');
      }
      up();
      w.appendChild(el('p', 'note', 'Antes de escribir se guarda una copia de seguridad del proyecto ' + n + ' (en «Mis proyectos»). Lo escrito se comprueba volviéndolo a leer.'));
      overlay('Analizar y combinar con el proyecto ' + n + ' de la SP', w, [{ label: 'Cancelar' }, { label: '⬆ Escribir en la SP', cls: 'primary', onClick: async function (close) {
        close(); busy(0.01, 'Preparando…');
        try {
          var files, built = null, P = null;
          if (mode === 'replace') { var s = await sourceFiles(src, busy); files = s.files; built = s.built; P = s.P; }
          else {
            var mg = V.mergeProjects(slot.P, A, mode); P = mg.P;
            built = await V.buildProjectFiles(P, slotName || P.name, function (f, t) { busy(f * 0.2, t); }); files = built.files.concat(unk);
          }
          var r = await V.sendProjectTo(n, files, function (f, t) { busy(0.2 + f * 0.8, t); }, { backup: slot.raw });
          SPL.step('Proyecto ' + n + ' de la SP escrito (' + mode + '): ' + files.length + ' archivos; comprobados ' + (V.d.verified || 0));
          busy(null, 'Proyecto ' + n + ' de la SP escrito (' + (mode === 'replace' ? 'sustituido' : mode === 'merge' ? 'mezclado' : mode === 'keep' ? 'conservando lo de la SP' : 'desplazando los choques') + '). Copia de seguridad hecha.');
          SPL.toast(src.label + ' combinado con el proyecto ' + n + ' de la SP', 'ok'); paint();
        } catch (e) { busy(null, ''); msg.textContent = e.message || String(e); SPL.fail(e, 'escribir en la SP'); }
      } }]);
    }
    async function paintFiles() {
      var bar2 = el('div', 'row');
      var vs = el('div', 'seg');
      [['int', 'Memoria de la SP'], ['sd', 'Tarjeta SD']].forEach(function (t) { var b = el('button', vol === t[0] ? 'on' : '', t[1]); b.onclick = function () { vol = t[0]; path = ''; paint(); }; vs.appendChild(b); });
      bar2.appendChild(vs);
      var crumbs = el('div', 'crumbs'), parts = path ? path.split('/') : [];
      var r0 = el('button', 'link', vol === 'sd' ? 'SD:' : 'SP:'); r0.onclick = function () { path = ''; paint(); }; crumbs.appendChild(r0);
      parts.forEach(function (p, i) { crumbs.appendChild(document.createTextNode(' / ')); var b = el('button', 'link', p); b.onclick = function () { path = parts.slice(0, i + 1).join('/'); paint(); }; crumbs.appendChild(b); });
      body.appendChild(bar2); body.appendChild(crumbs);
      var acts = el('div', 'row');
      var up = el('button', null, '⬆ Subir archivos aquí'), mk = el('button', null, '＋ Carpeta'), fi = el('input'); fi.type = 'file'; fi.multiple = true; fi.hidden = true;
      acts.appendChild(up); acts.appendChild(mk); acts.appendChild(fi); body.appendChild(acts);
      var full = function (n) { var p = path ? path + '/' + n : n; return vol === 'sd' ? 'SD:' + p : p; };
      up.onclick = function () { fi.value = ''; fi.click(); };
      fi.onchange = async function () {
        var fs = Array.prototype.slice.call(fi.files);
        for (var i = 0; i < fs.length; i++) {
          var f = fs[i], dst = full(f.name);
          var ex = await V.d.exists(dst);
          if (ex && !confirm('«' + f.name + '» ya existe en la SP. ¿Sustituirlo?')) continue;
          busy(0, 'Subiendo ' + f.name + '…');
          try { await V.d.writeFile(dst, new Uint8Array(await f.arrayBuffer()), function (a, b) { busy(a / b, 'Subiendo ' + f.name + '…'); }); }
          catch (e) { msg.textContent = 'No se pudo subir ' + f.name + ': ' + (e.message || e); }
        }
        busy(null, ''); paint();
      };
      mk.onclick = async function () {
        var n = await ui.ask('Nombre de la carpeta nueva', ''); if (!n) return;
        try { await V.d.mkdir(full(n.replace(/[\\\/:*?"<>|]+/g, '_'))); } catch (e) { msg.textContent = e.message || String(e); }
        paint();
      };
      var list = el('div', 'filelist'); list.appendChild(el('p', 'note', 'Leyendo…')); body.appendChild(list);
      var root = vol === 'sd' ? 'SD:' + path : path, entries;
      try { entries = await V.d.listDir(root, true); } catch (e) { list.innerHTML = ''; list.appendChild(el('p', 'note', 'No se pudo leer: ' + (e.message || e))); return; }
      list.innerHTML = '';
      if (!entries.length) list.appendChild(el('p', 'note', 'Carpeta vacía.'));
      entries.forEach(function (e) {
        var row = el('div', 'fileitem'), nm = el('button', 'link fname', (e.dir ? '📁 ' : '📄 ') + e.name);
        if (e.dir) nm.onclick = function () { path = path ? path + '/' + e.name : e.name; paint(); };
        row.appendChild(nm); row.appendChild(el('small', null, e.dir ? '' : fmtSize(e.size)));
        if (!e.dir) {
          var dl = el('button', 'small', '⬇'); dl.title = 'Descargar';
          dl.onclick = async function () { busy(0, 'Bajando ' + e.name + '…'); try { var u = await V.d.readFile(full(e.name), function (a, b) { busy(a / b); }); SPL.downloadBlob(new Blob([u]), e.name); busy(null, ''); } catch (x) { busy(null, ''); msg.textContent = x.message || String(x); } };
          row.appendChild(dl);
          if (/\.(wav|aif|aiff|mp3|flac|smp)$/i.test(e.name) && ui && ui.loadIntoSelectedPad) {
            var lp = el('button', 'small', '→ pad'); lp.title = 'Cargar en el pad elegido de la app';
            lp.onclick = async function () { busy(0, 'Bajando ' + e.name + '…'); try { var u = await V.d.readFile(full(e.name), function (a, b) { busy(a / b); }); busy(null, ''); var data = /\.smp$/i.test(e.name) ? SPL.sp.smpToWav(u).wav : u; await ui.loadIntoSelectedPad(new File([data], e.name.replace(/\.smp$/i, '.wav'))); } catch (x) { busy(null, ''); msg.textContent = x.message || String(x); } };
            row.appendChild(lp);
          }
        }
        var rn = el('button', 'small', '✎'); rn.title = 'Renombrar';
        rn.onclick = async function () { var n = await ui.ask('Nuevo nombre', e.name); if (!n || n === e.name) return; try { await V.d.rename(full(e.name), full(n.replace(/[\\\/:*?"<>|]+/g, '_'))); } catch (x) { msg.textContent = x.message || String(x); } paint(); };
        var del = el('button', 'small danger', '🗑'), armed = false; del.title = 'Borrar';
        del.onclick = async function () {
          if (!armed) { armed = true; del.textContent = '¿Seguro?'; setTimeout(function () { armed = false; del.textContent = '🗑'; }, 3000); return; }
          try { if (e.dir) await V.d.rmdir(full(e.name)); else await V.d.removeFile(full(e.name)); } catch (x) { msg.textContent = (e.dir ? 'Solo se pueden borrar carpetas vacías. ' : '') + (x.message || x); }
          paint();
        };
        row.appendChild(rn); row.appendChild(del);
        list.appendChild(row);
      });
      body.appendChild(el('p', 'note', 'Memoria de la SP: proyectos y muestras (ROLAND/SP-404MKII/PROJECT_xx). Tarjeta SD: IMPORT (lo que subas aparece en el IMPORT de la SP), EXPORT y BKUP. Borrar no se puede deshacer.'));
    }
    function paint() {
      paintHead(); body.innerHTML = '';
      if (V.connected()) { if (tab === 'proj') paintProjects(); else paintFiles(); }
      body.appendChild(prog); body.appendChild(msg);
    }
    V.onChange(function () { if (document.body.contains(wrap)) paintHead(); });
    m = ui.modal(sendSrc ? 'Enviar a la SP-404MK2' : 'SP-404MK2 por USB', wrap, [{ label: 'Cerrar' }], 'wide');
    paint();
    return m;
  };
})();
