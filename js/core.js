/* SP Live Head — núcleo: espacio de nombres, registro de pasos/consola e informe de error (.txt) */
(function () {
  'use strict';
  var MACHINE = window.SPL_MACHINE || { id: 'sp', name: 'SP-404MK2', app: 'SP Live Head', key: 'splive', db: 'splivehead', ext: 'splive', me: 'splive', padOrder: 'top', muteMax: 10, tempo: 'bank', feat: {} };
  var SPL = window.SPL = {
    version: '26.12.100',
    app: MACHINE.app,
    MACHINE: MACHINE,
    opts: {},          // opciones elegidas (se vuelcan en el informe)
    file: null,        // {name,size,type} del archivo abierto (nunca su contenido)
    partial: null,     // resultado parcial (resumen del proyecto)
    steps: [],         // cronología de pasos
    logs: [],          // últimas líneas de consola
    stage: 'inicio',
    errorCount: 0,
    autoDownloaded: false
  };

  var t0 = Date.now();
  function ts() { return ((Date.now() - t0) / 1000).toFixed(2) + 's'; }

  // ---- captura de consola ----
  ['log', 'info', 'warn', 'error'].forEach(function (lvl) {
    var orig = console[lvl];
    console[lvl] = function () {
      try {
        var line = '[' + ts() + '] ' + lvl.toUpperCase() + ' ' + Array.prototype.map.call(arguments, function (a) {
          if (a instanceof Error) return a.stack || a.message;
          if (typeof a === 'object') { try { return JSON.stringify(a); } catch (e) { return String(a); } }
          return String(a);
        }).join(' ');
        SPL.logs.push(line);
        if (SPL.logs.length > 300) SPL.logs.shift();
      } catch (e) { /* nada */ }
      return orig.apply(console, arguments);
    };
  });

  SPL.step = function (msg) {
    SPL.stage = msg;
    SPL.steps.push('[' + ts() + '] ' + msg);
    if (SPL.steps.length > 400) SPL.steps.shift();
    console.info('PASO: ' + msg);
  };

  SPL.toast = function (msg, kind) {
    var box = document.getElementById('toasts');
    if (!box) return;
    var d = document.createElement('div');
    d.className = 'toast ' + (kind || '');
    d.textContent = msg;
    box.appendChild(d);
    setTimeout(function () { d.classList.add('out'); }, 4200);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 4800);
  };

  SPL.buildReport = function (err, where) {
    var n = navigator, L = [];
    var mem = (performance && performance.memory) ? performance.memory : null;
    var coi = (typeof crossOriginIsolated !== 'undefined') ? crossOriginIsolated : 'n/d';
    L.push('INFORME DE ERROR — ' + SPL.app + ' v' + SPL.version);
    L.push('Fecha: ' + new Date().toISOString());
    L.push('Dónde ocurrió: ' + (where || 'n/d'));
    L.push('Etapa / progreso: ' + SPL.stage);
    L.push('');
    L.push('== Error ==');
    L.push('Mensaje: ' + (err && (err.message || String(err))));
    L.push('Pila:\n' + (err && err.stack ? err.stack : 'n/d'));
    L.push('');
    L.push('== Entorno ==');
    L.push('Navegador/UA: ' + n.userAgent);
    L.push('Plataforma: ' + (n.userAgentData && n.userAgentData.platform || n.platform));
    L.push('Núcleos: ' + n.hardwareConcurrency + ' · RAM (GB, aprox.): ' + (n.deviceMemory || 'n/d'));
    L.push('Pantalla: ' + screen.width + 'x' + screen.height + ' · ventana ' + innerWidth + 'x' + innerHeight + ' · dpr ' + devicePixelRatio);
    L.push('URL/protocolo: ' + location.protocol + '//' + (location.host || '') + (location.pathname || ''));
    L.push('Contexto seguro: ' + window.isSecureContext + ' · COOP/COEP (crossOriginIsolated): ' + coi);
    L.push('WebGPU: ' + (n.gpu ? 'sí' : 'no'));
    if (window.SHAudio) L.push(SHAudio.line());
    L.push('Web Audio: ' + (window.AudioContext || window.webkitAudioContext ? 'sí' : 'no') + ' · CompressionStream: ' + (typeof CompressionStream !== 'undefined'));
    L.push('Memoria JS: ' + (mem ? (Math.round(mem.usedJSHeapSize / 1048576) + ' MB usados de ' + Math.round(mem.jsHeapSizeLimit / 1048576) + ' MB') : 'n/d'));
    L.push('');
    L.push('== Opciones elegidas ==');
    try { L.push(JSON.stringify(SPL.opts)); } catch (e) { L.push('n/d'); }
    L.push('');
    L.push('== Archivo abierto (solo nombre, tamaño y tipo) ==');
    L.push(SPL.file ? (SPL.file.name + ' · ' + SPL.file.size + ' bytes · ' + (SPL.file.type || 'tipo n/d')) : 'ninguno');
    L.push('');
    L.push('== Resultado parcial ==');
    try { L.push(SPL.partial ? JSON.stringify(SPL.partial) : 'ninguno'); } catch (e) { L.push('n/d'); }
    L.push('');
    L.push('== Cronología de pasos ==');
    L.push(SPL.steps.join('\n') || 'vacía');
    L.push('');
    L.push('== Consola (últimas ~300 líneas) ==');
    L.push(SPL.logs.join('\n') || 'vacía');
    return L.join('\n');
  };

  SPL.downloadText = function (text, name, type) {
    var blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    SPL.downloadBlob(blob, name);
  };

  SPL.downloadBlob = function (blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); if (a.parentNode) a.parentNode.removeChild(a); }, 2000);
  };

  SPL.downloadReport = function (err, where) {
    var d = new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' +
      String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0') + String(d.getSeconds()).padStart(2, '0');
    SPL.downloadText(SPL.buildReport(err || SPL.lastError || new Error('Informe manual (sin error)'), where || (SPL.lastWhere || 'manual')),
      'sp-live-head-informe-' + stamp + '.txt');
  };

  SPL.fail = function (err, where) {
    SPL.errorCount++;
    SPL.lastError = err; SPL.lastWhere = where;
    console.error('ERROR en ' + where + ': ' + (err && err.stack || err));
    SPL.toast('Error: ' + (err && err.message || err) + ' — se ha descargado el informe (.txt)', 'err');
    var b = document.getElementById('btn-report');
    if (b) b.classList.add('alert');
    if (!SPL.autoDownloaded) {           // descarga automática del primer error; los demás con el botón
      SPL.autoDownloaded = true;
      try { SPL.downloadReport(err, where); } catch (e) { /* nada */ }
    }
  };

  window.addEventListener('error', function (e) { SPL.fail(e.error || new Error(e.message), 'window.onerror ' + (e.filename || '') + ':' + (e.lineno || '')); });
  window.addEventListener('unhandledrejection', function (e) { SPL.fail(e.reason instanceof Error ? e.reason : new Error(String(e.reason)), 'unhandledrejection'); });

  // ---- utilidades comunes ----
  SPL.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  SPL.BANKS = (MACHINE.banks || 'ABCDEFGHIJ').split('');     // SP: 10 bancos A–J · MPC Sample: 8 bancos A–H (pads y secuencias)

  /* ---- formatos de proyecto (los dos en las dos apps): cada lector se registra en SPL.formats[id] =
     { label, single: RegExp (un archivo suelto), fromZip(zip, nombre) → P | null, fromFiles(lista, nombre) → P | null }.
     null = «no es de este formato». El proyecto leído se ajusta a la máquina de la app con SPL.model.fitMachine. */
  SPL.formats = {};
  function order() { var o = (MACHINE.formats || ['sp', 'mpc']).filter(function (k) { return SPL.formats[k]; }); Object.keys(SPL.formats).forEach(function (k) { if (o.indexOf(k) < 0) o.push(k); }); return o; }
  async function fit(P) { if (P && SPL.model && SPL.model.fitMachine) SPL.model.fitMachine(P); return P; }
  SPL.machineIO = {
    get single() { var r = order().map(function (k) { return SPL.formats[k].single; }).filter(Boolean); return r.length ? { test: function (n) { return r.some(function (x) { return x.test(n); }); } } : null; },
    fromZip: async function (zip, name) {
      var o = order();
      for (var i = 0; i < o.length; i++) { var P = await SPL.formats[o[i]].fromZip(zip, name); if (P) return fit(P); }
      return null;
    },
    fromFiles: async function (items, name) {
      var o = order();
      for (var i = 0; i < o.length; i++) { var P = await SPL.formats[o[i]].fromFiles(items, name); if (P) return fit(P); }
      throw new Error('No encuentro un proyecto en lo que has elegido: abre la carpeta del proyecto de la SP-404MK2 (la que contiene PADCONF.BIN, PTN y SMPL), la del proyecto de la MPC Sample (la que contiene el .xpj y su carpeta «…_[ProjectData]») o su .zip.');
    }
  };
  /* Nombre «limpio» de un archivo suelto: Android y los navegadores añaden « (1)» al final al bajar dos veces el mismo
     («x.koala (1)», «x.zip (2)»); y si no tiene una extensión conocida, se mira el contenido (zip, Melodee, gzip del .xpj). */
  SPL.tidyFile = async function (f) {
    if (!f || !f.name) return f;
    var nm = String(f.name).replace(/\s*\(\d+\)\s*$/, '').replace(/\s+$/, '');
    if (!/\.(zip|splive|mpchead|koala(_\d+)?|xpj|mldp|als)$/i.test(nm)) {
      try {
        var h = new Uint8Array(await f.slice(0, 8).arrayBuffer()), t = String.fromCharCode.apply(null, h);
        if (t.slice(0, 4) === 'PK\u0003\u0004') nm += '.zip';
        else if (t === 'MELODEE1') nm += '.mldp';
        else if (h[0] === 0x1f && h[1] === 0x8b) nm += '.xpj';
      } catch (e) { }
    }
    if (nm === f.name) return f;
    SPL.step('Archivo «' + f.name + '» leído como «' + nm + '»');
    var g = new File([f], nm, { type: f.type, lastModified: f.lastModified });
    return g;
  };
  SPL.padLabel = function (bank, idx) { return bank + String(idx + 1).padStart(2, '0'); };
  SPL.fmtBpm = function (b) { return (Math.round(b * 10) / 10).toString(); };
})();
