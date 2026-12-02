/* SP Live Head — biblioteca de proyectos dentro de la app (IndexedDB).
 * Cada proyecto se guarda como el zip de Ableton Live 12 (es lo que ya contiene todo: notas, modos de pad, tempos, muestras),
 * más unos datos para la lista (nombre, fecha, tamaño, origen).
 */
(function () {
  'use strict';
  var SH = window.SH;
  var L = SH.lib = {};
  var DB = 'splivehead', STORE = 'projects', dbp = null;

  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('Este navegador no permite guardar proyectos dentro de la app (sin IndexedDB).')); return; }
      var rq = indexedDB.open(DB, 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE, { keyPath: 'id' }); };
      rq.onsuccess = function () { res(rq.result); };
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
