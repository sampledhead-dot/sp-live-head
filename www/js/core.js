/* SP Live Head — núcleo: espacio de nombres, registro de pasos/consola e informe de error (.txt) */
(function () {
  'use strict';
  var SH = window.SH = {
    version: '1.1.0',
    app: 'SP Live Head',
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
        SH.logs.push(line);
        if (SH.logs.length > 300) SH.logs.shift();
      } catch (e) { /* nada */ }
      return orig.apply(console, arguments);
    };
  });

  SH.step = function (msg) {
    SH.stage = msg;
    SH.steps.push('[' + ts() + '] ' + msg);
    if (SH.steps.length > 400) SH.steps.shift();
    console.info('PASO: ' + msg);
  };

  SH.toast = function (msg, kind) {
    var box = document.getElementById('toasts');
    if (!box) return;
    var d = document.createElement('div');
    d.className = 'toast ' + (kind || '');
    d.textContent = msg;
    box.appendChild(d);
    setTimeout(function () { d.classList.add('out'); }, 4200);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 4800);
  };

  SH.buildReport = function (err, where) {
    var n = navigator, L = [];
    var mem = (performance && performance.memory) ? performance.memory : null;
    var coi = (typeof crossOriginIsolated !== 'undefined') ? crossOriginIsolated : 'n/d';
    L.push('INFORME DE ERROR — ' + SH.app + ' v' + SH.version);
    L.push('Fecha: ' + new Date().toISOString());
    L.push('Dónde ocurrió: ' + (where || 'n/d'));
    L.push('Etapa / progreso: ' + SH.stage);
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
    L.push('Web Audio: ' + (window.AudioContext || window.webkitAudioContext ? 'sí' : 'no') + ' · CompressionStream: ' + (typeof CompressionStream !== 'undefined'));
    L.push('Memoria JS: ' + (mem ? (Math.round(mem.usedJSHeapSize / 1048576) + ' MB usados de ' + Math.round(mem.jsHeapSizeLimit / 1048576) + ' MB') : 'n/d'));
    L.push('');
    L.push('== Opciones elegidas ==');
    try { L.push(JSON.stringify(SH.opts)); } catch (e) { L.push('n/d'); }
    L.push('');
    L.push('== Archivo abierto (solo nombre, tamaño y tipo) ==');
    L.push(SH.file ? (SH.file.name + ' · ' + SH.file.size + ' bytes · ' + (SH.file.type || 'tipo n/d')) : 'ninguno');
    L.push('');
    L.push('== Resultado parcial ==');
    try { L.push(SH.partial ? JSON.stringify(SH.partial) : 'ninguno'); } catch (e) { L.push('n/d'); }
    L.push('');
    L.push('== Cronología de pasos ==');
    L.push(SH.steps.join('\n') || 'vacía');
    L.push('');
    L.push('== Consola (últimas ~300 líneas) ==');
    L.push(SH.logs.join('\n') || 'vacía');
    return L.join('\n');
  };

  SH.downloadText = function (text, name, type) {
    var blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    SH.downloadBlob(blob, name);
  };

  SH.downloadBlob = function (blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); if (a.parentNode) a.parentNode.removeChild(a); }, 2000);
  };

  SH.downloadReport = function (err, where) {
    var d = new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' +
      String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0') + String(d.getSeconds()).padStart(2, '0');
    SH.downloadText(SH.buildReport(err || SH.lastError || new Error('Informe manual (sin error)'), where || (SH.lastWhere || 'manual')),
      'sp-live-head-informe-' + stamp + '.txt');
  };

  SH.fail = function (err, where) {
    SH.errorCount++;
    SH.lastError = err; SH.lastWhere = where;
    console.error('ERROR en ' + where + ': ' + (err && err.stack || err));
    SH.toast('Error: ' + (err && err.message || err) + ' — se ha descargado el informe (.txt)', 'err');
    var b = document.getElementById('btn-report');
    if (b) b.classList.add('alert');
    if (!SH.autoDownloaded) {           // descarga automática del primer error; los demás con el botón
      SH.autoDownloaded = true;
      try { SH.downloadReport(err, where); } catch (e) { /* nada */ }
    }
  };

  window.addEventListener('error', function (e) { SH.fail(e.error || new Error(e.message), 'window.onerror ' + (e.filename || '') + ':' + (e.lineno || '')); });
  window.addEventListener('unhandledrejection', function (e) { SH.fail(e.reason instanceof Error ? e.reason : new Error(String(e.reason)), 'unhandledrejection'); });

  // ---- utilidades comunes ----
  SH.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  SH.BANKS = 'ABCDEFGHIJ'.split('');
  SH.padLabel = function (bank, idx) { return bank + String(idx + 1).padStart(2, '0'); };
  SH.fmtBpm = function (b) { return (Math.round(b * 10) / 10).toString(); };
})();
