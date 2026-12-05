/* SP Live Head — biblioteca de proyectos dentro de la app (IndexedDB «splivehead»).
 * Cada proyecto se guarda en el formato propio de la app (zip .splive: project.json + muestras WAV; kind 'splive');
 * los guardados con la v1.1 (zip de Live, sin kind) se siguen abriendo.
 * Regla de las apps nuevas de Sampled Head: la base se abre SIN número de versión fijo (las copias .shdatos de sh-core
 * pueden haberla creado con otra versión).
 */
(function () {
  'use strict';
  var SPL = window.SPL;
  var L = SPL.lib = {};
  var DB = (SPL.MACHINE && SPL.MACHINE.db) || 'splivehead', STORE = 'projects', dbp = null;

  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('Este navegador no permite guardar proyectos dentro de la app (sin IndexedDB).')); return; }
      var rq = indexedDB.open(DB);
      rq.onupgradeneeded = function () { if (!rq.result.objectStoreNames.contains(STORE)) rq.result.createObjectStore(STORE, { keyPath: 'id' }); };
      rq.onsuccess = function () {
        var d = rq.result;
        if (d.objectStoreNames.contains(STORE)) { res(d); return; }
        var v = d.version + 1; d.close();                         // la base existe sin el almacén: se crea subiendo la versión
        var r2 = indexedDB.open(DB, v);
        r2.onupgradeneeded = function () { if (!r2.result.objectStoreNames.contains(STORE)) r2.result.createObjectStore(STORE, { keyPath: 'id' }); };
        r2.onsuccess = function () { res(r2.result); }; r2.onerror = function () { rej(r2.error); };
      };
      rq.onerror = function () { rej(rq.error || new Error('No se pudo abrir la base de datos de proyectos.')); };
    });
    dbp.catch(function () { dbp = null; });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(STORE, mode), st = t.objectStore(STORE), out = fn(st);
        t.oncomplete = function () { res(out && out.result !== undefined ? out.result : undefined); };
        t.onerror = t.onabort = function () { rej(t.error || new Error('Error al guardar en la app (¿falta espacio?).')); };
      });
    });
  }
  L.newId = function () { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); };
  L.put = function (rec) { return tx('readwrite', function (st) { return st.put(rec); }); };
  L.get = function (id) { return tx('readonly', function (st) { return st.get(id); }); };
  L.del = function (id) { return tx('readwrite', function (st) { return st.delete(id); }); };
  L.list = function () {
    return tx('readonly', function (st) { return st.getAll(); }).then(function (a) {
      return (a || []).sort(function (x, y) { return y.savedAt - x.savedAt; });
    });
  };
})();
