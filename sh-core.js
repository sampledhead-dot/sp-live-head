/* sh-core.js — base común de las apps de Sampled Head (v1.9.0: Google Drive en todas las apps, ver sh-cloud.js · v1.8.5: descripciones cortas · v1.8.4: descripciones de «Otras apps» al día · v1.8.3: la copia de datos incluye los proyectos del Sample Pack Builder · v1.8.2: MPC-Head (mpchead) y melodee.get · v1.8.1: SP Live Head recibe kits con secuencia (paquete) · v1.8.0: SP Live Head (splive) en «Enviar a…» y en las copias de datos · v1.5.0: menú común «☰ Menú» igual en todas las apps · v1.4.1: copias que se suman sin cambiar la versión de la base · v1.4.0: app única SampledHead para Android · v1.3.0: envío directo entre apps Android instaladas · v1.2.2: + biblioteca del Editor (shed-projects) · v1.2.1: GlitchHead)
 * Copia de este archivo en cada app (no editar allí: se edita en SH-apps/sh-core y se reparte con
 * `node sh-core/sync.js`).
 *
 *  SH.APPS                     lista de apps (id, nombre, dirección web, qué reciben)
 *  SH.bridge.send(to, items)   deja audio/notas en la bandeja de otra app
 *  SH.bridge.inbox(me)         lo que han mandado a esta app
 *  SH.bridge.watch(me, cb)     avisa cuando llega algo (al abrir, al volver a la pestaña y al instante)
 *  SH.open(id)                 abre otra app (escritorio: el programa instalado; web: pestaña nueva)
 *  SH.ui.sendSheet(opts)       hoja «Enviar a…» con todas las apps
 *  SH.ui.receiveSheet(me, cb)  hoja «Recibido» con lo que hay en la bandeja
 *  SH.ui.menu(opts)            1.5.0: menú común «☰ Menú» (mismas secciones desplegables y en el mismo orden en todas las apps)
 *  SH.models.get(url, opts)    descarga un modelo una sola vez para todas las apps
 *  SH.engine                   motor local de IA (solo Windows y Mac)
 *  SH.wav.encode / decode      WAV de 16/24 bits
 *
 * Bandeja: en la web es la base IndexedDB «sh-bridge» (compartida por todas las apps del mismo dominio de
 * GitHub Pages); en Windows y Mac es la carpeta Documentos/SampledHead/Bandeja, que comparten todos los
 * programas. Cada app tiene su buzón «v2:in:<id>» con una lista de elementos:
 *   { id, name, from, ts, kind:'pad'|'loop'|'stem'|'phrase'|'notes'|'kit', wav:ArrayBuffer|null, sr, secs,
 *     bpm?, key?, notes?:[{t,d,p,v}], meta?:{} }
 *  1.8.1 · Paquete «sonidos + secuencia» (lo recibe SP Live Head): varios elementos con el mismo meta.pack = {id, name, n}.
 *     Sonidos: kind 'pad' con meta.slot (0…), meta.role ('d' batería · 'b' bajo · 'k' teclas · 's' sampler · 'c' chops),
 *     meta.label, meta.gate (true = suena mientras dura la nota), meta.pos (true = slot es el número de pad dentro de su grupo:
 *     0–15 primer banco, 16–31 segundo) y meta.ref (a qué se refieren las notas si no es slot). Secuencia: un elemento kind 'notes' sin audio con bpm y
 *     notes:[{t, d, p, v}] (t y d en pulsos, p = slot, v = 1…127) y meta.beats (largo del patrón en pulsos).
 */
(function (G) {
  'use strict';
  if (G.SH && G.SH.core) return;
  const VERSION = '1.9.0';
  const BASE = 'https://sampledhead-dot.github.io/';
  const D = G.shDesktop || null;                 // API del envoltorio de escritorio (preload), si existe

  const APPS = [
    { id: 'sampler', name: 'SampledHead App', path: 'sampledhead-app/', takes: ['pad', 'loop', 'stem', 'phrase', 'kit', 'notes'], desc: 'Sampler de pads' },
    { id: 'editor', name: 'SampledHead Editor', path: 'sampledhead-editor/', takes: ['pad', 'loop', 'stem', 'phrase'], desc: 'Editor de audio' },
    { id: 'crazyhead', name: 'CrazyHead', path: 'CrazyHead/', takes: ['loop', 'stem', 'pad', 'phrase'], desc: 'Trocea loops al azar' },
    { id: 'fuzzhead', name: 'FuzzHead', path: 'FuzzHead/', takes: ['stem', 'loop', 'phrase', 'pad'], desc: 'Guitarra o bajo a sinte' },
    { id: 'glitchhead', name: 'GlitchHead', path: 'GlitchHead/', takes: ['loop', 'stem', 'pad', 'phrase'], desc: 'Efectos glitch' },
    { id: 'spb', name: 'Sample Pack Builder', path: 'spb-head/', takes: ['stem', 'loop'], desc: 'Packs de samples' },
    { id: 'tuner', name: 'TunerHead', path: 'Sampledhead-tuner/', takes: ['stem', 'loop', 'notes'], desc: 'Afinador, acordes y escala' },
    { id: 'tonopad', name: 'TonoPad', path: 'Tono-Pad/', takes: ['stem', 'loop', 'pad', 'notes'], desc: 'Tono y pads afinados' },
    { id: 'splive', name: 'SP Live Head', path: 'sp-live-head/', takes: ['pad', 'loop', 'stem', 'phrase', 'kit', 'notes'], desc: 'Proyectos de la SP-404MKII' },
    { id: 'mpchead', name: 'MPC-Head', path: 'mpc-head/', takes: ['pad', 'loop', 'stem', 'phrase', 'kit', 'notes'], desc: 'Proyectos de la MPC Sample' }
  ];
  APPS.forEach(a => { a.url = BASE + a.path; });
  const appById = id => APPS.find(a => a.id === id) || null;

  /* ---------------- WAV ---------------- */
  function channelsOf(src) {
    if (!src) return { ch: [], sr: 44100 };
    if (typeof src.getChannelData === 'function') {
      const ch = []; for (let c = 0; c < src.numberOfChannels; c++) ch.push(src.getChannelData(c));
      return { ch, sr: src.sampleRate };
    }
    if (src.channels) return { ch: src.channels, sr: src.sampleRate || src.sr || 44100 };
    return { ch: [], sr: 44100 };
  }
  function encode(src, bits) {
    bits = bits === 16 ? 16 : 24;
    const { ch, sr } = channelsOf(src), nc = Math.max(1, Math.min(2, ch.length)), n = ch.length ? ch[0].length : 0;
    const bps = bits / 8, data = n * nc * bps, buf = new ArrayBuffer(44 + data), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + data, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, nc, true); v.setUint32(24, sr, true); v.setUint32(28, sr * nc * bps, true);
    v.setUint16(32, nc * bps, true); v.setUint16(34, bits, true); w(36, 'data'); v.setUint32(40, data, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
      let s = ch[c][i]; s = s > 1 ? 1 : s < -1 ? -1 : s || 0;
      if (bits === 16) { v.setInt16(o, Math.round(s * 32767), true); o += 2; }
      else { const x = Math.round(s * 8388607); v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); o += 3; }
    }
    return buf;
  }
  async function decode(ab, ctx) {
    const own = !ctx; ctx = ctx || new (G.OfflineAudioContext || G.webkitOfflineAudioContext)(1, 1, 44100);
    const b = await ctx.decodeAudioData(ab.slice(0));
    if (own) { /* OfflineAudioContext no necesita cerrarse */ }
    return b;
  }

  /* ---------------- Bandeja (web: IndexedDB) ---------------- */
  const IDB = {
    _db: null,
    open() {
      return this._db || (this._db = new Promise((ok, ko) => {
        const q = indexedDB.open('sh-bridge', 1);
        q.onupgradeneeded = () => { if (!q.result.objectStoreNames.contains('kv')) q.result.createObjectStore('kv'); };
        q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error);
      }));
    },
    async get(k) { const d = await this.open(); return new Promise((ok, ko) => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); }); },
    async set(k, v) { const d = await this.open(); return new Promise((ok, ko) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => ok(); t.onerror = () => ko(t.error); }); },
    async del(k) { const d = await this.open(); return new Promise((ok, ko) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = () => ok(); t.onerror = () => ko(t.error); }); }
  };
  let chan = null; try { chan = new BroadcastChannel('sh-bridge'); } catch (e) {}
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function normItem(it, from) {
    const o = Object.assign({}, it);
    o.id = o.id || uid(); o.from = o.from || from || '?'; o.ts = o.ts || Date.now(); o.kind = o.kind || 'pad';
    if (o.audio) { o.wav = encode(o.audio, 24); const c = channelsOf(o.audio); o.sr = c.sr; o.secs = c.ch.length ? c.ch[0].length / c.sr : 0; delete o.audio; }
    if (o.wav && !(o.wav instanceof ArrayBuffer) && o.wav.buffer) o.wav = o.wav.buffer.slice(o.wav.byteOffset, o.wav.byteOffset + o.wav.byteLength);
    o.name = String(o.name || 'Audio').slice(0, 120);
    return o;
  }

  /* ---------------- Android (1.3.0): cada APK tiene su almacenamiento, así que la bandeja viaja de una app a otra por el
     programa (SHAndroid.outBegin/sendTo → intent com.sampledhead.RECIBIR → bandeja propia, que se lee en /__bandeja__/).
     Con APK anteriores a la 1.4.0 no existe y se sigue como en el navegador. ---------------- */
  const AND = (!D && G.SHAndroid && typeof G.SHAndroid.outBegin === 'function') ? G.SHAndroid : null;
  /* 1.4.0: dentro de la app única SampledHead para Android todas las apps comparten origen (como en GitHub Pages): la
     bandeja es la de la web (IndexedDB) y SH.open cambia de vista sin salir de la app (SHSuite.open). */
  const SUITE = (!D && G.SHSuite && typeof G.SHSuite.open === 'function') ? G.SHSuite : null;
  function packItem(o) {
    const meta = Object.assign({}, o); delete meta.wav;
    const j = new TextEncoder().encode(JSON.stringify(meta)), w = o.wav ? new Uint8Array(o.wav) : new Uint8Array(0);
    const out = new Uint8Array(8 + j.length + w.length); out.set([83, 72, 73, 49]); new DataView(out.buffer).setUint32(4, j.length, true);
    out.set(j, 8); out.set(w, 8 + j.length); return out;
  }
  function unpackItem(ab) {
    const u = new Uint8Array(ab); if (u[0] !== 83 || u[1] !== 72 || u[2] !== 73 || u[3] !== 49) throw new Error('elemento no válido');
    const n = new DataView(ab).getUint32(4, true), meta = JSON.parse(new TextDecoder().decode(u.subarray(8, 8 + n)));
    if (u.length > 8 + n) meta.wav = ab.slice(8 + n); return meta;
  }
  function b64(u) { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); }
  async function pullNative(me) {   // pasa lo recibido por el programa Android a la bandeja de la web
    if (!AND) return 0;
    let names = []; try { names = JSON.parse(AND.inboxList() || '[]'); } catch (e) {}
    if (!names.length) return 0;
    const got = [], done = [];
    for (const n of names) {
      try { const r = await fetch('/__bandeja__/' + encodeURIComponent(n), { cache: 'no-store' }); if (!r.ok) continue; got.push(unpackItem(await r.arrayBuffer())); done.push(n); }
      catch (e) { console.warn('[sh-core] bandeja Android', n, e); done.push(n); }
    }
    if (got.length) { const k = 'v2:in:' + me; let cur = []; try { cur = (await IDB.get(k)) || []; } catch (e) {} await IDB.set(k, cur.concat(got).slice(-64)); }
    if (done.length) AND.inboxDone(done.join(','));
    return got.length;
  }

  const bridge = {
    /* items: [{name, kind, audio:AudioBuffer | wav:ArrayBuffer, bpm, key, notes, meta}] */
    async send(to, items, from) {
      const list = (Array.isArray(items) ? items : [items]).map(it => normItem(it, from || bridge.me));
      if (D && D.bridge) { await D.bridge.put(to, list); }
      else if (AND) {
        const a = appById(to);
        if (!AND.hasApp(to)) throw new Error((a ? a.name : to) + ' no está instalada en este móvil. Instálala desde el portal (Descargar apps → Android) o usa la versión web.');
        const names = [];
        for (const it of list) {
          const u = packItem(it), id = AND.outBegin(); if (id < 0) throw new Error('No se pudo preparar el envío');
          for (let i = 0; i < u.length; i += 393216) AND.chunk(id, b64(u.subarray(i, i + 393216)));
          const nm = AND.outEnd(id); if (!nm) throw new Error('No se pudo preparar el envío'); names.push(nm);
        }
        if (!AND.sendTo(to, names.join(','))) throw new Error('No se pudo abrir ' + (a ? a.name : to));
        bridge._sentAndroid = true;
      }
      else {
        const k = 'v2:in:' + to; let cur = []; try { cur = (await IDB.get(k)) || []; } catch (e) {}
        cur = cur.concat(list).slice(-64);
        await IDB.set(k, cur);
      }
      try { chan && chan.postMessage({ to, n: list.length, from: from || bridge.me }); } catch (e) {}
      if (SUITE) try { SUITE.notify(to); } catch (e) {}
      return list.length;
    },
    async inbox(me) {
      me = me || bridge.me;
      if (D && D.bridge) return (await D.bridge.list(me)) || [];
      try { await pullNative(me); } catch (e) { console.warn('[sh-core] bandeja Android:', e); }
      try { return (await IDB.get('v2:in:' + me)) || []; } catch (e) { return []; }
    },
    async remove(me, ids) {
      me = me || bridge.me;
      if (D && D.bridge) return D.bridge.remove(me, ids || null);
      if (!ids) return IDB.del('v2:in:' + me);
      const cur = ((await IDB.get('v2:in:' + me)) || []).filter(x => !ids.includes(x.id));
      return cur.length ? IDB.set('v2:in:' + me, cur) : IDB.del('v2:in:' + me);
    },
    /* Llama a cb(items) cuando hay algo nuevo en el buzón de «me» */
    watch(me, cb) {
      bridge.me = me;
      // 1.5.0: una sola vigilancia por app (el menú común puede tomar el relevo del botón «⇄ Apps»: se cambia el aviso)
      if (bridge._w && bridge._w.me === me) { bridge._w.cb = cb; return bridge._w.check; }
      const W = bridge._w = { me, cb };
      let busy = false, lastSig = '';
      const check = W.check = async () => {
        if (busy) return; busy = true;
        try {
          const items = await bridge.inbox(me);
          const sig = items.map(x => x.id).join(',');
          if (items.length && sig !== lastSig) { lastSig = sig; await W.cb(items); }
          if (!items.length) lastSig = '';
        } catch (e) { console.warn('[sh-core] bandeja:', e); }
        busy = false;
      };
      setTimeout(check, 1200);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
      G.addEventListener('focus', check);
      G.addEventListener('sh-bandeja', check);   // Android: acaba de llegar algo de otra app
      if (chan) chan.onmessage = e => { if (e.data && e.data.to === me) check(); };
      if (D && D.bridge && D.bridge.onArrive) D.bridge.onArrive(me, check);
      return check;
    },
    me: null
  };

  /* ---------------- Abrir otra app ---------------- */
  async function open(id) {
    const a = appById(id); if (!a) return false;
    if (D && D.openApp) { try { if (await D.openApp(id)) return true; } catch (e) {} }
    if (SUITE) { if (SUITE.open(id)) return true; alert(a.name + ' no está dentro de esta versión de SampledHead.'); return false; }
    if (AND) { if (bridge._sentAndroid) { bridge._sentAndroid = false; return true; }   // el envío ya la ha abierto
      if (AND.openApp(id)) return true;
      alert(a.name + ' no está instalada en este móvil. Instálala desde el portal (Descargar apps → Android) o usa la versión web.'); return false; }
    const w = G.open(a.url, '_blank'); return !!w;
  }

  /* ---------------- Modelos (una sola descarga para todas las apps) ---------------- */
  const MODEL_CACHE = 'sh-models-v1';
  const models = {
    /* Devuelve el ArrayBuffer del modelo. onProgress(fracción 0–1, bytes, total) */
    async get(url, opts) {
      opts = opts || {}; const prog = opts.onProgress || (() => {});
      if (D && D.models) return D.models.get(url, opts.name || url.split('/').pop(), p => prog(p.frac, p.bytes, p.total));
      let cache = null; try { cache = await caches.open(MODEL_CACHE); const hit = await cache.match(url); if (hit) { prog(1); return await hit.arrayBuffer(); } } catch (e) {}
      // Sample Pack Builder guardaba los modelos aparte: se reaprovechan
      try { const old = await caches.open('spb-models-v1'); const hit = await old.match(url); if (hit) { const ab = await hit.arrayBuffer(); try { cache && await cache.put(url, new Response(ab.slice(0))); } catch (e) {} prog(1); return ab; } } catch (e) {}
      const r = await fetch(url); if (!r.ok) throw new Error('No se pudo descargar el modelo (' + r.status + '): ' + url);
      const total = +r.headers.get('content-length') || opts.size || 0;
      let ab;
      if (r.body && r.body.getReader) {
        const rd = r.body.getReader(), parts = []; let got = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; prog(total ? got / total : 0, got, total); }
        const u = new Uint8Array(got); let o = 0; for (const p of parts) { u.set(p, o); o += p.length; } ab = u.buffer;
      } else ab = await r.arrayBuffer();
      try { cache && await cache.put(url, new Response(ab.slice(0), { headers: { 'content-type': 'application/octet-stream' } })); } catch (e) { console.warn('[sh-core] no se pudo guardar el modelo en caché:', e); }
      prog(1); return ab;
    },
    async has(url) {
      if (D && D.models) return D.models.has(url);
      try { const c = await caches.open(MODEL_CACHE); return !!(await c.match(url)); } catch (e) { return false; }
    }
  };

  /* ---------------- Motor local (Windows y Mac) ---------------- */
  const engine = {
    available: !!(D && D.engine),
    async status() { return D && D.engine ? D.engine.status() : { installed: false, running: false, reason: 'Solo en las apps de Windows y Mac' }; },
    async install(parts, onProgress) { if (!D || !D.engine) throw new Error('El motor local solo está en las apps de Windows y Mac'); return D.engine.install(parts || [], onProgress || (() => {})); },
    /* task: 'separate' | 'sam' | 'lyrics' | 'notes'. input: {wav:ArrayBuffer} o {path}. Devuelve {files:[{name, wav:ArrayBuffer}], data:{}} */
    async run(task, input, params, onProgress) { if (!D || !D.engine) throw new Error('El motor local solo está en las apps de Windows y Mac'); return D.engine.run(task, input, params || {}, onProgress || (() => {})); }
  };

  /* ---------------- Copia de los datos de una app (.shdatos) ----------------
   * Para pasar una app de la web (o de otro navegador u ordenador) a la plataforma SampledHead de escritorio.
   * En la web todas las apps comparten el dominio, así que cada app solo copia lo suyo (OWN).
   * Formato: «SHDAT1» + u32 largo del JSON + JSON + datos binarios seguidos (ArrayBuffer, vistas tipadas y Blob). */
  const OWN = {
    sampler: { idb: ['sampler'], ls: k => (k.startsWith('sampledhead.') && !k.startsWith('sampledhead.tuner')) || k.startsWith('sh_'),
      state: (db, st, k) => k === 'proj:__auto__' || /^gen:\d+$/.test(String(k)) },   // autoguardado y sonidos actuales del generador
    editor: { idb: ['shed-projects'], ls: k => k.startsWith('shed.') },
    crazyhead: { idb: ['crazyhead'], ls: k => k.startsWith('crazyhead.'), state: (db, st) => st === 'aud' },   // loops A–D que están cargados ahora
    fuzzhead: { idb: [], ls: k => k.startsWith('fuzzhead-') || k.startsWith('trazo-gs1-') },
    glitchhead: { idb: [], ls: k => k.startsWith('glitchhead.') },
    tuner: { idb: [], ls: k => k.startsWith('sampledhead.tuner') },
    tonopad: { idb: ['tonopad'], ls: k => k.startsWith('tonopad.') },
    chuleta: { idb: [], ls: k => k.startsWith('chuleta') },
    spb: { idb: ['spb-projects'], ls: k => k.startsWith('spb') },   // 1.8.3: proyectos del Sample Pack Builder
    splive: { idb: ['splivehead'], ls: k => k.startsWith('splive.') },
    mpchead: { idb: ['mpchead'], ls: k => k.startsWith('mpchead.') }
  };
  const TA = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];
  async function enc(v, bins) {
    if (v == null || typeof v !== 'object') return v;
    if (v instanceof ArrayBuffer) { bins.push(new Uint8Array(v)); return { __b: bins.length - 1 }; }
    if (ArrayBuffer.isView(v)) { bins.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return { __t: v.constructor.name, __b: bins.length - 1 }; }
    if (typeof Blob !== 'undefined' && v instanceof Blob) { bins.push(new Uint8Array(await v.arrayBuffer())); return { __blob: v.type || '', __b: bins.length - 1, __name: v.name || null }; }
    if (v instanceof Date) return { __date: v.getTime() };
    if (v instanceof Map) return { __map: await enc([...v.entries()], bins) };
    if (v instanceof Set) return { __set: await enc([...v.values()], bins) };
    if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await enc(x, bins)); return o; }
    const o = {}; for (const k of Object.keys(v)) o[k] = await enc(v[k], bins); return o;
  }
  function dec(v, bins) {
    if (v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(x => dec(x, bins));
    if (v.__b != null && v.__t) { const u = bins[v.__b], C = TA.includes(v.__t) ? G[v.__t] : Uint8Array, ab = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); return v.__t === 'DataView' ? new DataView(ab) : new C(ab); }
    if (v.__b != null && v.__blob != null) { const u = bins[v.__b]; return v.__name ? new File([u], v.__name, { type: v.__blob }) : new Blob([u], { type: v.__blob }); }
    if (v.__b != null && Object.keys(v).length === 1) { const u = bins[v.__b]; return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength); }
    if (v.__date != null) return new Date(v.__date);
    if (v.__map) return new Map(dec(v.__map, bins));
    if (v.__set) return new Set(dec(v.__set, bins));
    const o = {}; for (const k of Object.keys(v)) o[k] = dec(v[k], bins); return o;
  }
  const req = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
  function openDb(name, version, upgrade) {
    return new Promise((ok, ko) => {
      const r = version ? indexedDB.open(name, version) : indexedDB.open(name);
      let t = setTimeout(() => ko(new Error('La base «' + name + '» está ocupada: cierra las otras pestañas de esta app y vuelve a intentarlo')), 6000);
      r.onupgradeneeded = e => { if (upgrade) upgrade(r.result, r.transaction, e.oldVersion); };
      r.onsuccess = () => { clearTimeout(t); ok(r.result); }; r.onerror = () => { clearTimeout(t); ko(r.error); }; r.onblocked = () => {};
    });
  }
  const keyStr = k => (typeof k) + ':' + (typeof k === 'object' ? JSON.stringify(k) : String(k));
  const copyName = (n, i) => String(n) + (i > 1 ? ' (copia ' + i + ')' : ' (copia)');
  const strip = (v, kp) => { if (!v || typeof v !== 'object' || ArrayBuffer.isView(v) || v instanceof ArrayBuffer || (typeof Blob !== 'undefined' && v instanceof Blob)) return v; const o = Object.assign({}, v); if (typeof kp === 'string') delete o[kp]; delete o.name; delete o.nombre; return o; };
  function setPath(v, kp, val) { if (typeof kp !== 'string') return v; const o = Object.assign({}, v); if (val === undefined) delete o[kp]; else o[kp] = val; return o; }
  async function same(a, b) {   // comparación profunda (también binarios y Blob)
    const bA = [], bB = []; const ja = JSON.stringify(await enc(a, bA)), jb = JSON.stringify(await enc(b, bB));
    if (ja !== jb || bA.length !== bB.length) return false;
    for (let i = 0; i < bA.length; i++) { const x = bA[i], y = bB[i]; if (x.byteLength !== y.byteLength) return false; for (let j = 0; j < x.length; j++) if (x[j] !== y[j]) return false; }
    return true;
  }
  function putAll(db, s, recs, clear) {
    return new Promise((ok, ko) => {
      const tx = db.transaction(s.name, 'readwrite'), st = tx.objectStore(s.name); if (clear) st.clear();
      for (const r of recs) { if (s.keyPath != null || r.k === undefined) st.put(r.v); else st.put(r.v, r.k); }
      tx.oncomplete = ok; tx.onerror = () => ko(tx.error); tx.onabort = () => ko(tx.error);
    });
  }
  /* Ajustes de localStorage: si ambos son listas o colecciones de objetos (escenas, presets propios, afinaciones…) se
     suman; cualquier otro ajuste se queda como está en este dispositivo. */
  function mergeLs(cur, inc) {
    let a, b; try { a = JSON.parse(cur); b = JSON.parse(inc); } catch (e) { return null; }
    const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
    if (Array.isArray(a) && Array.isArray(b) && b.length && b.every(isObj) && a.every(isObj)) {
      const seen = new Set(a.map(x => JSON.stringify(x))), out = a.slice();
      for (const x of b) { if (seen.has(JSON.stringify(x))) continue; let y = x;
        const nm = ['name', 'nombre', 'n', 'title'].find(f => typeof x[f] === 'string');
        let dup = false;
        if (nm) for (let n = 1; out.some(z => z[nm] === y[nm]) && n < 500; n++) { y = Object.assign({}, x, { [nm]: copyName(x[nm], n) }); if (seen.has(JSON.stringify(y))) { dup = true; break; } }
        if (dup) continue; out.push(y); seen.add(JSON.stringify(y)); }
      return JSON.stringify(out);
    }
    if (isObj(a) && isObj(b) && Object.keys(b).length && Object.values(b).every(isObj) && Object.values(a).every(isObj)) {
      const out = Object.assign({}, a);
      for (const [k, v] of Object.entries(b)) { if (!(k in out)) out[k] = v; else if (JSON.stringify(out[k]) !== JSON.stringify(v)) { for (let n = 1; n < 500; n++) { const nk = copyName(k, n); if (!(nk in out)) { out[nk] = v; break; } if (JSON.stringify(out[nk]) === JSON.stringify(v)) break; } } }
      return JSON.stringify(out);
    }
    return null;
  }
  const backup = {
    owned: me => OWN[me] || null,
    /* Devuelve un Blob con los datos de la app «me» */
    async export(me) {
      const own = OWN[me]; if (!own) throw new Error('Esta app no tiene datos que copiar');
      const bins = [], data = { app: me, core: VERSION, ts: Date.now(), from: location.href, ls: {}, idb: [] };
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (own.ls(k)) data.ls[k] = localStorage.getItem(k); }
      let have = null; try { if (indexedDB.databases) have = (await indexedDB.databases()).map(x => x.name); } catch (e) {}
      for (const name of own.idb) {
        if (have && !have.includes(name)) continue;          // no se crea una base vacía (la app no podría prepararla después)
        let db; try { db = await openDb(name); } catch (e) { continue; }
        const d = { name, version: db.version, stores: [] };
        for (const sn of [...db.objectStoreNames]) {
          const tx = db.transaction(sn, 'readonly'), st = tx.objectStore(sn);
          const s = { name: sn, keyPath: st.keyPath, autoIncrement: st.autoIncrement, indexes: [...st.indexNames].map(n => { const ix = st.index(n); return { name: n, keyPath: ix.keyPath, unique: ix.unique, multiEntry: ix.multiEntry }; }), records: [] };
          const keys = await req(st.getAllKeys()), vals = await req(st.getAll());
          for (let k = 0; k < keys.length; k++) s.records.push({ k: await enc(keys[k], bins), v: await enc(vals[k], bins) });
          d.stores.push(s);
        }
        db.close(); data.idb.push(d);
      }
      const js = new TextEncoder().encode(JSON.stringify(data)), hd = new Uint8Array(10);
      hd.set([83, 72, 68, 65, 84, 49]); new DataView(hd.buffer).setUint32(6, js.length, true);
      const lens = new Uint8Array(4 * bins.length); bins.forEach((b, i) => new DataView(lens.buffer).setUint32(i * 4, b.byteLength, true));
      const cnt = new Uint8Array(4); new DataView(cnt.buffer).setUint32(0, bins.length, true);
      return new Blob([hd, js, cnt, lens, ...bins], { type: 'application/octet-stream' });
    },
    parse(ab) {
      const u = new Uint8Array(ab); if (String.fromCharCode(...u.slice(0, 6)) !== 'SHDAT1') throw new Error('No es una copia de datos de Sampled Head (.shdatos)');
      const dv = new DataView(ab), n = dv.getUint32(6, true), data = JSON.parse(new TextDecoder().decode(u.slice(10, 10 + n)));
      let o = 10 + n; const cnt = dv.getUint32(o, true); o += 4; const lens = []; for (let i = 0; i < cnt; i++) { lens.push(dv.getUint32(o, true)); o += 4; }
      const bins = lens.map(l => { const b = u.subarray(o, o + l); o += l; return b; });
      return { data, bins };
    },
    /* Añade los datos de la copia a los de la app (sh-core 1.2.0: por defecto NO se borra ni se sobrescribe nada).
       - Proyectos, kits, presets…: lo que no existe se añade; lo idéntico se salta; si hay algo con el mismo nombre pero
         distinto, se guarda aparte con «(copia)» en el nombre.
       - Estado de trabajo (autoguardado, loops cargados…, ver OWN.state) y ajustes: se quedan los de este dispositivo
         (solo se añaden si faltan).
       - Listas guardadas en ajustes (escenas, presets propios, afinaciones…): se suman.
       Con { replace: true } hace lo de antes (sustituir). Devuelve un resumen. */
    async restore(me, ab, opt) {
      const { data, bins } = backup.parse(ab), own = OWN[me], replace = !!(opt && opt.replace);
      if (data.app !== me) throw new Error('Esta copia es de otra app (' + data.app + ')');
      const res = { nuevos: 0, iguales: 0, copias: 0, ajustes: 0, fecha: data.ts, modo: replace ? 'sustituir' : 'sumar' };
      if (replace) for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (own.ls(k)) localStorage.removeItem(k); }
      for (const [k, v] of Object.entries(data.ls)) {
        const cur = localStorage.getItem(k);
        if (replace || cur == null) { localStorage.setItem(k, v); res.ajustes++; continue; }
        if (cur === v) continue;
        const m = mergeLs(cur, v); if (m != null && m !== cur) { localStorage.setItem(k, m); res.ajustes++; }
      }
      for (const d of data.idb) {
        let db = await openDb(d.name);
        if (!db.objectStoreNames.length) {   // 1.4.1: base recién creada (la app aún no se había abierto): se hace con la MISMA versión que la copia
          db.close(); await new Promise(ok => { const q = indexedDB.deleteDatabase(d.name); q.onsuccess = q.onerror = q.onblocked = () => ok(); });
          db = await openDb(d.name, d.version || 1, (udb, tx) => { for (const s of d.stores) { const st = udb.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement }); for (const ix of s.indexes) st.createIndex(ix.name, ix.keyPath, { unique: ix.unique, multiEntry: ix.multiEntry }); } });
        }
        const missing = d.stores.some(s => !db.objectStoreNames.contains(s.name)) || db.version < d.version;
        if (missing) {
          // antes: Math.max(d.version, db.version + 1), que dejaba en la versión 2 una base que la app abre con la 1 → la app
          // no podía abrirla y no se veía nada (sampler en la app única de Android, 24-11-2026)
          const v = db.version < d.version ? d.version : db.version + 1; db.close();
          db = await openDb(d.name, v, (udb, tx) => {
            for (const s of d.stores) {
              let st = udb.objectStoreNames.contains(s.name) ? tx.objectStore(s.name) : udb.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
              for (const ix of s.indexes) if (!st.indexNames.contains(ix.name)) st.createIndex(ix.name, ix.keyPath, { unique: ix.unique, multiEntry: ix.multiEntry });
            }
          });
        }
        const ren = new Map();   // claves cambiadas (p. ej. id de proyecto) para mover con ellas lo que cuelga de esa clave en otros almacenes
        const stores = d.stores.slice().sort((a, b) => (a.keyPath == null) - (b.keyPath == null));   // primero los de clave interna (proyectos)
        for (const s of stores) {
          const recs = s.records.map(r => ({ k: dec(r.k, bins), v: dec(r.v, bins) }));
          if (replace) { await putAll(db, s, recs, true); res.nuevos += recs.length; continue; }
          const ex = await new Promise((ok, ko) => { const tx = db.transaction(s.name, 'readonly'), st = tx.objectStore(s.name); const a = st.getAllKeys(), b = st.getAll(); tx.oncomplete = () => ok({ keys: a.result, vals: b.result }); tx.onerror = () => ko(tx.error); });
          const have = new Map(); ex.keys.forEach((k, i) => have.set(keyStr(k), ex.vals[i]));
          const out = [];
          for (const r of recs) {
            let k = r.k, v = r.v;
            for (const [o, n] of ren) if (typeof k === 'string' && (k === o || k.startsWith(o + '#'))) { k = n + k.slice(o.length); break; }   // audio de un proyecto renombrado
            const cur = have.get(keyStr(k));
            if (cur === undefined) { out.push({ k, v }); have.set(keyStr(k), v); res.nuevos++; continue; }
            if (await same(cur, v)) { res.iguales++; continue; }
            if (own.state && own.state(d.name, s.name, k)) { res.iguales++; continue; }   // estado de trabajo: manda este dispositivo
            if (typeof k === 'number' && s.autoIncrement) { if (s.keyPath != null) v = setPath(v, s.keyPath, undefined); out.push({ k: undefined, v }); res.copias++; continue; }
            let nk = null, dup = false;
            if (typeof k === 'number') { nk = Math.max(k, ...[...have.keys()].filter(x => x.startsWith('number:')).map(x => +x.slice(7))) + 1; }
            else for (let n = 1; n < 500; n++) {   // ¿ya se añadió antes como «(copia)»? (importar la misma copia dos veces no duplica)
              const ck = copyName(String(k), n), hv = have.get(keyStr(ck));
              if (hv === undefined) { nk = ck; break; }
              if (await same(strip(hv, s.keyPath), strip(v, s.keyPath))) { nk = ck; dup = true; break; }
            }
            if (typeof k === 'string' && s.keyPath != null) ren.set(k, nk);
            if (dup) { res.iguales++; continue; }
            if (v && typeof v === 'object' && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer) && !(typeof Blob !== 'undefined' && v instanceof Blob)) {
              v = Object.assign({}, v);
              if (s.keyPath != null) v = setPath(v, s.keyPath, nk);
              if (typeof v.name === 'string') v.name = v.name === String(k) ? String(nk) : copyName(v.name);
              else if (typeof v.nombre === 'string') v.nombre = copyName(v.nombre);
            }
            out.push({ k: s.keyPath != null ? undefined : nk, v }); have.set(keyStr(nk), v); res.copias++;
          }
          await putAll(db, s, out, false);
        }
        db.close();
      }
      res.registros = res.nuevos + res.copias;   // compatibilidad con quien leía «registros»
      return res;
    },
    summary(r) { return 'Copia añadida: ' + r.nuevos + ' elementos nuevos' + (r.copias ? ', ' + r.copias + ' guardados como «(copia)» porque ya tenías uno distinto con el mismo nombre' : '') + (r.iguales ? ', ' + r.iguales + ' que ya tenías' : '') + (r.ajustes ? ' y ' + r.ajustes + ' listas o ajustes que faltaban' : '') + '. No se ha borrado nada.'; },
    fileName(me) { const a = appById(me); return (a ? a.name : me).replace(/[^A-Za-z0-9]+/g, '-') + '-datos-' + new Date().toISOString().slice(0, 10) + '.shdatos'; },
    download(blob, name) { if (blob && blob.type === 'application/zip' && !/\.zip$/i.test(name)) blob = new Blob([blob], { type: 'application/octet-stream' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); },
    /* Interfaz común: hoja con «Guardar copia» y «Recuperar copia» */
    sheet(me) {
      const { sh, close } = ui.sheet('Copia de tus datos', 'Kits, presets, proyectos y ajustes de esta app. Sirve para pasarlos a SampledHead para Windows y Mac (Inicio → «Traer mis datos») o a otro navegador.');
      backup.rows(me, sh);
      const foot = el('div', 'shc-foot'), c = el('button', 'shc-b', 'Cerrar'); c.onclick = close; foot.appendChild(c); sh.appendChild(foot);
    },
    /* Las dos filas «Guardar copia» y «Añadir una copia» (las usan la hoja de arriba y el menú común) */
    rows(me, sh) {
      const r1 = el('div', 'shc-row'), i1 = el('div'); i1.appendChild(el('b', null, 'Guardar copia (.shdatos)')); i1.appendChild(el('small', null, 'Descarga un archivo con todo lo que tiene guardado esta app'));
      const b1 = el('button', 'shc-b pri', 'Guardar');
      b1.onclick = async () => { b1.disabled = true; b1.textContent = 'Preparando…'; try { const bl = await backup.export(me); backup.download(bl, backup.fileName(me)); b1.textContent = 'Guardado (' + (bl.size / 1048576).toFixed(1) + ' MB)'; } catch (e) { b1.textContent = 'Error'; alert(e.message || e); b1.disabled = false; } };
      r1.appendChild(i1); r1.appendChild(b1); sh.appendChild(r1);
      const r2 = el('div', 'shc-row'), i2 = el('div'); i2.appendChild(el('b', null, 'Añadir una copia')); i2.appendChild(el('small', null, 'Suma a esta app los proyectos, kits y presets de un archivo .shdatos (de la web, del móvil o de otro ordenador). No se borra ni se sobrescribe nada: lo que se llame igual pero sea distinto se guarda como «(copia)».'));
      const b2 = el('button', 'shc-b', 'Elegir archivo'), fi = el('input'); fi.type = 'file'; fi.accept = '.shdatos'; fi.hidden = true;
      fi.onchange = async () => { const f = fi.files[0]; fi.value = ''; if (!f) return;
        if (!confirm('Se añadirá lo que trae «' + f.name + '» a lo que ya tienes en esta app (sin borrar nada) y se recargará. ¿Seguir?')) return;
        try { const r = await backup.restore(me, await f.arrayBuffer()); alert(backup.summary(r)); location.reload(); } catch (e) { alert('No se pudo recuperar: ' + (e.message || e)); } };
      b2.onclick = () => fi.click();
      r2.appendChild(i2); r2.appendChild(b2); r2.appendChild(fi); sh.appendChild(r2);
    }
  };
  /* En la plataforma de escritorio: si «Traer mis datos» dejó una copia para esta app, se aplica al abrirla */
  if (D && D.backup && D.info) {
    const tryPending = async () => {
      try {
        const info = await D.info(); const ab = await D.backup.pending(); if (!ab) return;
        let r, n = 0; const all = [];
        for (let buf = ab; buf && n < 20; buf = await D.backup.pending(), n++) { r = await backup.restore(info.appId, buf); all.push(r); }   // pueden venir varias (web, móvil…)
        console.log('[sh-core] copias añadidas', all); alert(all.map(backup.summary).join('\n')); location.reload();
      } catch (e) { console.error('[sh-core] no se pudo aplicar la copia', e); alert('No se pudieron traer los datos: ' + (e.message || e)); }
    };
    if (document.readyState === 'complete') setTimeout(tryPending, 800); else G.addEventListener('load', () => setTimeout(tryPending, 800));
  }

  /* ---------------- Interfaz: hojas «Enviar a…» y «Recibido» ---------------- */
  const CSS = '.shc-ov{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:99999;display:flex;align-items:flex-end;justify-content:center;font:14px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}' +
    '@media(min-width:640px){.shc-ov{align-items:center}}' +
    '.shc-sh{background:#1b1712;color:#f3efe9;width:min(520px,100%);max-height:86vh;overflow:auto;border-radius:16px 16px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));box-shadow:0 10px 40px rgba(0,0,0,.5)}' +
    '@media(min-width:640px){.shc-sh{border-radius:16px}}' +
    '.shc-sh h3{margin:0 0 4px;font-size:17px}.shc-sh .shc-sub{opacity:.7;font-size:12.5px;margin-bottom:10px}' +
    '.shc-row{display:flex;align-items:center;gap:10px;padding:10px;border-radius:10px;background:#2a241d;margin:6px 0}' +
    '.shc-row b{display:block}.shc-row small{opacity:.7}.shc-row>div{flex:1;min-width:0}' +
    '.shc-b{appearance:none;border:0;border-radius:9px;padding:8px 12px;font:600 13px system-ui,sans-serif;cursor:pointer;background:#3a3229;color:#f3efe9}' +
    '.shc-b.pri{background:#d65f00;color:#fff}.shc-b:disabled{opacity:.45;cursor:default}' +
    '.shc-foot{display:flex;gap:8px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap}' +
    '.shc-chk{display:flex;gap:8px;align-items:center;margin:8px 2px;font-size:13px}';
  function ensureCss() { if (document.getElementById('shc-css')) return; const s = document.createElement('style'); s.id = 'shc-css'; s.textContent = CSS; document.head.appendChild(s); }
  function el(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function sheet(title, sub) {
    ensureCss();
    const ov = el('div', 'shc-ov'), sh = el('div', 'shc-sh');
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-label', title);
    sh.appendChild(el('h3', null, title)); if (sub) sh.appendChild(el('div', 'shc-sub', sub));
    ov.appendChild(sh); document.body.appendChild(ov);
    const close = () => { ov.remove(); document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    return { ov, sh, close };
  }
  const KIND = { pad: 'sonido', loop: 'loop', stem: 'pista', phrase: 'frase', notes: 'notas', kit: 'kit' };

  const ui = {
    /* opts: { from, title?, kinds:[...], count?:n, getItems: async (toApp)=>items, onDone? } */
    sendSheet(opts) {
      const from = opts.from || bridge.me, kinds = opts.kinds || ['pad'];
      const { sh, close } = sheet(opts.title || 'Enviar a…', (opts.count ? opts.count + ' elemento' + (opts.count === 1 ? '' : 's') + ' · ' : '') +
        (D ? 'Se guarda en Documentos/SampledHead/Bandeja.' : SUITE ? 'Llega al momento a la otra app de SampledHead.' : AND ? 'Se pasa a la app instalada en este móvil y se abre.' : 'Se guarda en este navegador para las demás apps de Sampled Head.'));
      const openChk = el('label', 'shc-chk'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = opts.openAfter !== false;
      if (AND) { cb.checked = true; openChk.hidden = true; }   // en Android la otra app se abre siempre al recibir
      openChk.appendChild(cb); openChk.appendChild(document.createTextNode('Abrir la app al enviar'));
      APPS.filter(a => a.id !== from).forEach(a => {
        const inst = SUITE ? SUITE.has(a.id) : !AND || AND.hasApp(a.id), ok = inst && kinds.some(k => a.takes.includes(k));
        const row = el('div', 'shc-row'), info = el('div');
        info.appendChild(el('b', null, a.name)); info.appendChild(el('small', null, a.desc));
        const b = el('button', 'shc-b pri', inst ? 'Enviar' : 'No instalada'); b.disabled = !ok; if (!inst) b.title = 'Instálala desde el portal (Descargar apps → Android)'; else if (!ok) b.title = 'Esta app no recibe ' + kinds.map(k => KIND[k] || k).join(' ni ');
        b.onclick = async () => {
          b.disabled = true; b.textContent = 'Enviando…';
          try {
            const items = await opts.getItems(a.id);
            if (!items || !items.length) { b.textContent = 'Nada que enviar'; return; }
            const n = await bridge.send(a.id, items, from);
            b.textContent = 'Enviado (' + n + ')';
            if (cb.checked) await open(a.id);
            opts.onDone && opts.onDone(a.id, n);
            setTimeout(close, 600);
          } catch (e) { console.error(e); b.textContent = 'Error'; b.disabled = false; if (opts.onError) opts.onError(e); else if (AND) alert(e.message || e); }
        };
        row.appendChild(info); row.appendChild(b); sh.appendChild(row);
      });
      sh.appendChild(openChk);
      const foot = el('div', 'shc-foot'), c = el('button', 'shc-b', 'Cerrar'); c.onclick = close; foot.appendChild(c); sh.appendChild(foot);
      return close;
    },
    /* Muestra lo recibido. onTake(items) debe cargarlos; devuelve true si se han usado (se borran de la bandeja) */
    async receiveSheet(me, onTake, items) {
      items = items || await bridge.inbox(me);
      if (!items.length) return false;
      const { sh, close } = sheet('Recibido de otras apps', 'En la bandeja');
      const take = async list => {
        try { const used = await onTake(list); if (used !== false) await bridge.remove(me, list.map(x => x.id)); }
        catch (e) { console.error(e); alert('No se pudo cargar: ' + (e && e.message || e)); }
      };
      // 1.8.1: un paquete (sonidos + secuencia) se enseña y se carga junto, en una sola fila
      const rows = [], packs = {};
      items.forEach(it => { const k = it.meta && it.meta.pack && it.meta.pack.id; if (!k) { rows.push([it]); return; } if (!packs[k]) rows.push(packs[k] = []); packs[k].push(it); });
      rows.slice().reverse().forEach(grp => {
        const it = grp[0], pk = grp.length > 1 || (it.meta && it.meta.pack) ? (it.meta && it.meta.pack) || {} : null;
        const row = el('div', 'shc-row'), info = el('div'), src = appById(it.from);
        if (pk) {
          const nS = grp.filter(x => x.wav).length, nt = grp.filter(x => x.kind === 'notes')[0];
          info.appendChild(el('b', null, pk.name || it.name));
          info.appendChild(el('small', null, nS + ' sonido' + (nS === 1 ? '' : 's') + (nt ? ' + secuencia (' + nt.notes.length + ' notas' + (nt.bpm ? ', ' + Math.round(nt.bpm * 10) / 10 + ' BPM' : '') + ')' : '') + ' · de ' + (src ? src.name : it.from)));
        } else {
          info.appendChild(el('b', null, it.name));
          info.appendChild(el('small', null, (KIND[it.kind] || it.kind) + ' · de ' + (src ? src.name : it.from) +
            (it.secs ? ' · ' + it.secs.toFixed(1) + ' s' : '') + (it.bpm ? ' · ' + Math.round(it.bpm) + ' BPM' : '') + (it.notes ? ' · ' + it.notes.length + ' notas' : '')));
        }
        const b = el('button', 'shc-b pri', 'Cargar'); b.onclick = async () => { b.disabled = true; await take(grp); row.remove(); if (!sh.querySelector('.shc-row')) close(); };
        row.appendChild(info); row.appendChild(b); sh.appendChild(row);
      });
      const foot = el('div', 'shc-foot');
      const all = el('button', 'shc-b pri', 'Cargar todo'); all.onclick = async () => { all.disabled = true; await take(items); close(); };
      const del = el('button', 'shc-b', 'Vaciar bandeja'); del.onclick = async () => { await bridge.remove(me, null); close(); };
      const later = el('button', 'shc-b', 'Más tarde'); later.onclick = close;
      foot.appendChild(del); foot.appendChild(later); if (rows.length > 1) foot.appendChild(all); sh.appendChild(foot);
      return true;
    },
    sheet,
    /* Botón flotante «⇄ Apps» para las apps que no tienen un menú propio para esto.
     * opts: { me, kinds:[...], provide: async ()=>items|null, accept: async (items)=>bool, pos:'left'|'right', bottom:px } */
    dock(opts) {
      // 1.5.0: si la app tiene el menú común, «Enviar a…», «Recibido» y la copia de datos van dentro del menú (sin botón flotante)
      ui._dockOpts = opts;
      if (ui._menu) { ui._menu.adoptDock(opts); return { refresh: () => ui._menu.refresh(), button: null }; }
      const h = { refresh: () => (h._r ? h._r() : ui._menu && ui._menu.refresh()), button: null };
      const go = () => { if (ui._menu) { ui._menu.adoptDock(opts); return; } const r = ui._dockFloat(opts); h._r = r.refresh; h.button = r.button; };
      if (document.readyState === 'complete') setTimeout(go, 0); else G.addEventListener('load', () => setTimeout(go, 0), { once: true });
      return h;
    },
    _dockFloat(opts) {
      ensureCss();
      if (!document.getElementById('shc-dock-css')) {
        const s = document.createElement('style'); s.id = 'shc-dock-css';
        s.textContent = '.shc-dock{position:fixed;z-index:9990;bottom:calc(var(--shc-bottom,14px) + env(safe-area-inset-bottom));border:0;border-radius:999px;padding:9px 13px;font:700 13px system-ui,sans-serif;background:#d65f00;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer;opacity:.92}' +
          '.shc-dock:hover{opacity:1}.shc-dock i{font-style:normal;background:#fff;color:#d65f00;border-radius:999px;padding:0 6px;margin-left:6px;font-size:12px}' +
          '@media print{.shc-dock{display:none}}';
        document.head.appendChild(s);
      }
      const b = el('button', 'shc-dock'); b.type = 'button'; b.title = 'Enviar a otras apps de Sampled Head o recoger lo recibido';
      b.style[opts.pos === 'right' ? 'right' : 'left'] = 'calc(14px + env(safe-area-inset-' + (opts.pos === 'right' ? 'right' : 'left') + '))';
      if (opts.bottom != null) b.style.setProperty('--shc-bottom', opts.bottom + 'px');
      const paint = n => { b.textContent = opts.label || '⇄ Apps'; if (n) { const i = el('i', null, String(n)); b.appendChild(i); } };
      paint(0);
      const refresh = async () => { if (opts.backupOnly) return; try { paint((await bridge.inbox(opts.me)).length); } catch (e) {} };
      b.onclick = async () => {
        const n = opts.backupOnly ? 0 : (await bridge.inbox(opts.me)).length;
        const { sh, close } = sheet('Apps de Sampled Head', n ? n + ' elemento' + (n === 1 ? '' : 's') + ' recibido' + (n === 1 ? '' : 's') : 'Bandeja vacía');
        const r1 = el('div', 'shc-row'), i1 = el('div'); i1.appendChild(el('b', null, 'Recibido')); i1.appendChild(el('small', null, 'Lo que te han enviado las otras apps'));
        const b1 = el('button', 'shc-b pri', 'Ver'); b1.disabled = !n; b1.onclick = async () => { close(); await ui.receiveSheet(opts.me, async l => { const ok = await opts.accept(l); setTimeout(refresh, 300); return ok; }); };
        r1.appendChild(i1); r1.appendChild(b1); sh.appendChild(r1);
        const r2 = el('div', 'shc-row'), i2 = el('div'); i2.appendChild(el('b', null, 'Enviar a…')); i2.appendChild(el('small', null, opts.sendHint || 'Manda el audio actual a otra app'));
        const b2 = el('button', 'shc-b pri', 'Elegir app'); b2.disabled = !opts.provide;
        b2.onclick = async () => {
          const items = opts.provide ? await opts.provide() : null;
          if (!items || !items.length) { b2.textContent = 'No hay audio que enviar'; return; }
          close(); ui.sendSheet({ from: opts.me, kinds: opts.kinds || items.map(x => x.kind || 'pad'), count: items.length, getItems: async () => items });
        };
        r2.appendChild(i2); r2.appendChild(b2); if (!opts.backupOnly) sh.appendChild(r2); else r1.remove();
        if (OWN[opts.me]) { const r3 = el('div', 'shc-row'), i3 = el('div'); i3.appendChild(el('b', null, 'Copia de tus datos')); i3.appendChild(el('small', null, 'Guardar o recuperar kits, presets y proyectos (para pasarlos a SampledHead de escritorio u otro navegador)'));
          const b3 = el('button', 'shc-b', 'Abrir'); b3.onclick = () => { close(); backup.sheet(opts.me); }; r3.appendChild(i3); r3.appendChild(b3); sh.appendChild(r3); }
        if (D && D.openFolder) { const r3 = el('div', 'shc-foot'), b3 = el('button', 'shc-b', 'Abrir la carpeta compartida'); b3.onclick = () => D.openFolder(); r3.appendChild(b3); sh.appendChild(r3); }
      };
      document.body.appendChild(b); ui._dockBtn = b;
      if (!opts.backupOnly) bridge.watch(opts.me, async items => { paint(items.length); if (opts.autoOpen !== false) await ui.receiveSheet(opts.me, async l => { const ok = await opts.accept(l); setTimeout(refresh, 300); return ok; }, items); });
      return { refresh, button: b };
    },
    /* Convierte un elemento recibido en un File de audio (para las apps que cargan desde un <input type=file>) */
    toFile(it) { return new File([it.wav], String(it.name || 'audio').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) + '.wav', { type: 'audio/wav' }); },
    /* Mete un archivo en un <input type=file> de la app como si lo hubiera elegido el usuario */
    feedInput(input, file) {
      if (typeof input === 'string') input = document.querySelector(input);
      if (!input) return false;
      const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true })); input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
  };


  /* ---------------- 1.5.0: informe de error común (.txt) ----------------
   * SH.report.install({ me, version, options: ()=>({…}), auto: false }) recoge errores, pasos y las últimas 300 líneas de
   * consola; SH.report.download(where?, err?) descarga el .txt con lo que piden las normas de entrega de las apps. */
  const report = (() => {
    const lines = [], steps = []; let cfg = { me: 'app' }, autos = 0, installed = false;
    const now = () => new Date().toISOString().slice(11, 23);
    function push(kind, args) { try { lines.push(now() + ' [' + kind + '] ' + Array.from(args).map(a => a && a.stack ? a.stack : typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')); if (lines.length > 300) lines.splice(0, lines.length - 300); } catch (e) {} }
    function install(o) {
      cfg = Object.assign(cfg, o || {}); if (installed) return; installed = true;
      ['log', 'info', 'warn', 'error'].forEach(k => { const f = console[k]; console[k] = function () { push(k, arguments); return f.apply(console, arguments); }; });
      G.addEventListener('error', e => { push('window.onerror', [e.message + ' ' + (e.filename || '') + ':' + (e.lineno || '') + (e.error && e.error.stack ? '\n' + e.error.stack : '')]); if (cfg.auto && autos++ < 2) download('window.onerror', e.error || e.message); });
      G.addEventListener('unhandledrejection', e => { push('unhandledrejection', [e.reason && e.reason.stack || e.reason]); if (cfg.auto && autos++ < 2) download('promesa sin capturar', e.reason); });
    }
    function step(t) { steps.push(now() + '  ' + t); if (steps.length > 200) steps.shift(); }
    function text(where, err) {
      const a = appById(cfg.me), n = navigator, sc = G.screen || {}, mem = performance && performance.memory;
      let o = ''; try { o = JSON.stringify(cfg.options ? cfg.options() : {}, null, 1); } catch (e) { o = '(no se pudieron leer)'; }
      return ['INFORME DE ERROR · ' + (a ? a.name : cfg.me), 'Versión: ' + (typeof cfg.version === 'function' ? cfg.version() : cfg.version || '?') + ' · sh-core ' + VERSION,
        'Fecha: ' + new Date().toString(), 'Dónde: ' + (where || 'informe manual'), 'Mensaje: ' + (err ? (err.message || err) : '(informe manual)'), 'Stack: ' + (err && err.stack || '-'), '',
        'Navegador/UA: ' + n.userAgent, 'Plataforma: ' + (n.platform || '') + ' · ' + (D ? 'escritorio' : SUITE ? 'Android (app única)' : AND ? 'Android' : 'web'),
        'Núcleos: ' + (n.hardwareConcurrency || '?') + ' · RAM: ' + (n.deviceMemory ? n.deviceMemory + ' GB' : '?') + ' · Pantalla: ' + (sc.width || '?') + 'x' + (sc.height || '?') + ' @' + (G.devicePixelRatio || 1) + 'x',
        'URL: ' + location.href + ' · contexto seguro: ' + (G.isSecureContext ? 'sí' : 'no') + ' · COOP/COEP (aislado): ' + (G.crossOriginIsolated ? 'sí' : 'no') + ' · WebGPU: ' + ('gpu' in n ? 'sí' : 'no'), ...(G.SHAudio ? [G.SHAudio.line()] : []), ...(G.SHNat && G.SHNat.native ? [G.SHNat.line()] : []),
        'Memoria JS: ' + (mem ? Math.round(mem.usedJSHeapSize / 1048576) + '/' + Math.round(mem.jsHeapSizeLimit / 1048576) + ' MB' : '?'),
        'Opciones: ' + o, '', '--- Cronología ---'].concat(steps, ['', '--- Consola (últimas ' + lines.length + ' líneas) ---'], lines).join('\n');
    }
    function download(where, err) {
      const a = appById(cfg.me), name = (a ? a.name : cfg.me).replace(/[^A-Za-z0-9]+/g, '-') + '-v' + (typeof cfg.version === 'function' ? cfg.version() : cfg.version || '') + '-informe-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.txt';
      backup.download(new Blob([text(where, err)], { type: 'text/plain' }), name);
    }
    return { install, step, text, download };
  })();

  /* ---------------- 1.5.0: menú común «☰ Menú» ----------------
   * Las mismas secciones, con el mismo nombre y en el mismo orden en todas las apps (petición del usuario, 24-11-2026):
   *   Proyecto · Importar · Exportar · Otras apps · Copia de tus datos · Ajustes · Ayuda
   * opts: {
   *   me, name?, version?, lang?: ()=>'es'|'en', button?: elemento o selector (el botón de la app que abre el menú),
   *   proyecto, importar, exportar, ajustes, ayuda: [elemento…]   (una sección sin elementos no sale)
   *   apps: { kinds, provide: async ()=>items, accept: async items=>bool, sendHint, extra:[elemento…] } | false
   *   guide: ()=>…, report: ()=>…, button: 'auto' (crea un botón ☰ fijo arriba a la derecha), onOpen: ()=>…
 *   Si la app llama a SH.ui.dock (antes o después), sus opciones pasan a «Otras apps» y no sale el botón flotante.
   * }
   * elemento: { label?, hint?, icon?, pri?, click: '#selector' (pulsa ese botón de la app) | run: fn | node: elemento/selector
   *             (se mueve dentro del menú tal cual, con sus eventos), show?: ()=>bool }
   *   Si no se da label, se usa el texto del botón de «click» (así sale ya traducido por la app). */
  const MCSS = '.shm-ov{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:99990;display:none;justify-content:flex-end;font:14px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}' +
    '.shm-ov.on{display:flex}' +
    '.shm{background:#1b1712;color:#f3efe9;width:min(420px,100%);height:100%;overflow:auto;padding:calc(12px + env(safe-area-inset-top)) 12px calc(18px + env(safe-area-inset-bottom));box-shadow:-10px 0 40px rgba(0,0,0,.5);-webkit-overflow-scrolling:touch}' +
    '.shm-h{display:flex;align-items:center;gap:10px;margin:2px 2px 10px}.shm-h b{font-size:18px;flex:1}.shm-h small{display:block;font-weight:500;opacity:.65;font-size:12px}' +
    '.shm-x{appearance:none;border:0;background:#3a3229;color:#f3efe9;border-radius:10px;min-width:40px;height:40px;font:700 18px system-ui;cursor:pointer}' +
    '.shm details{background:#241f19;border-radius:12px;margin:8px 0;border:1px solid #3a3229}' +
    '.shm summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;padding:12px 12px;font-weight:700;font-size:15px;min-height:48px}' +
    '.shm summary::-webkit-details-marker{display:none}.shm summary::after{content:"\\25BE";margin-left:auto;opacity:.6;transition:transform .15s}' +
    '.shm details[open] summary::after{transform:rotate(180deg)}.shm summary .ic{width:26px;text-align:center;font-size:17px}' +
    '.shm summary small{font-weight:500;opacity:.6;font-size:12px;margin-left:4px}' +
    '.shm-in{padding:0 8px 10px}' +
    '.shm-it{appearance:none;display:flex;width:100%;text-align:left;align-items:center;gap:10px;border:0;border-radius:10px;background:#2f2820;color:#f3efe9;padding:10px 12px;margin:5px 0;min-height:44px;font:600 14px system-ui,sans-serif;cursor:pointer}' +
    '.shm-it:hover{background:#3a3229}.shm-it.pri{background:#d65f00;color:#fff}.shm-it .ic{width:22px;text-align:center;flex:none}' +
    '.shm-it span{flex:1;min-width:0}.shm-it small{display:block;font-weight:500;opacity:.7;font-size:12px;margin-top:1px}' +
    '.shm-t{font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;opacity:.6;margin:12px 2px 2px}.shm-in>.shm-t:first-child{margin-top:4px}' +
    '.shm-node{margin:6px 0}.shm .shc-row{margin:5px 0}.shm-foot{opacity:.55;font-size:12px;text-align:center;margin-top:14px}' +
    '.shm-badge{display:inline-block;min-width:18px;padding:0 5px;margin-left:5px;border-radius:999px;background:#d65f00;color:#fff;font:700 11px/18px system-ui;text-align:center;vertical-align:middle}' +
    '.shm-fab{position:fixed;z-index:9991;top:calc(10px + env(safe-area-inset-top));right:calc(12px + env(safe-area-inset-right));width:44px;height:44px;border-radius:12px;border:0;background:#d65f00;color:#fff;font:700 21px system-ui;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer}' +
    '@media print{.shm-ov,.shm-fab{display:none!important}}';
  const MT = {
    es: { menu: 'Menú', proyecto: 'Proyecto', importar: 'Importar', exportar: 'Exportar', apps: 'Otras apps', datos: 'Copia de tus datos', ajustes: 'Ajustes', ayuda: 'Ayuda',
      proyectoS: 'nuevo, guardar, abrir', importarS: 'traer audio', exportarS: 'archivos y máquinas', appsS: 'enviar y recibir', datosS: 'pasar a otro dispositivo', ajustesS: 'preferencias', ayudaS: 'guía e informe',
      send: 'Enviar a otra app…', sendH: 'Lo que tienes ahora, a otra app de Sampled Head', recv: 'Recibido de otras apps', recvH: 'Lo que te han enviado', recv0: 'La bandeja está vacía',
      openApp: 'Abrir otra app', folder: 'Abrir la carpeta compartida', guide: 'Guía de uso', report: 'Descargar informe (.txt)', reportH: 'Para mandarlo si algo falla', close: 'Cerrar' },
    en: { menu: 'Menu', proyecto: 'Project', importar: 'Import', exportar: 'Export', apps: 'Other apps', datos: 'Backup of your data', ajustes: 'Settings', ayuda: 'Help',
      proyectoS: 'new, save, open', importarS: 'bring audio in', exportarS: 'files and devices', appsS: 'send and receive', datosS: 'move to another device', ajustesS: 'preferences', ayudaS: 'guide and report',
      send: 'Send to another app…', sendH: 'What you have now, to another Sampled Head app', recv: 'Received from other apps', recvH: 'What other apps sent you', recv0: 'The inbox is empty',
      openApp: 'Open another app', folder: 'Open the shared folder', guide: 'User guide', report: 'Download report (.txt)', reportH: 'To send it if something fails', close: 'Close' }
  };
  const SECS = [['proyecto', '📁'], ['importar', '📥'], ['exportar', '⬇'], ['apps', '⇄'], ['datos', '💾'], ['ajustes', '⚙'], ['ayuda', '?']];
  ui.menu = function (opts) {
    if (!document.getElementById('shm-css')) { const st = document.createElement('style'); st.id = 'shm-css'; st.textContent = MCSS; document.head.appendChild(st); }
    ensureCss();
    const me = opts.me, a = appById(me), L = () => MT[(opts.lang && opts.lang()) === 'en' ? 'en' : 'es'];
    const ov = el('div', 'shm-ov'), pn = el('div', 'shm'); pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-modal', 'true');
    ov.appendChild(pn); document.body.appendChild(ov);
    const KEY = 'shc-menu-' + me; let inboxN = 0;
    let btn = typeof opts.button === 'string' && opts.button !== 'auto' ? document.querySelector(opts.button) : opts.button;
    if (opts.button === 'auto' || !btn) { btn = el('button', 'shm-fab'); btn.type = 'button'; document.body.appendChild(btn); }   // apps sin sitio en la cabecera
    function q(x) { return typeof x === 'string' ? document.querySelector(x) : x; }
    // los bloques que se mueven al menú se buscan ya, antes de que el menú los saque de su sitio
    for (const [id] of SECS) for (const it of (id === 'apps' ? (opts.apps && opts.apps.extra) || [] : Array.isArray(opts[id]) ? opts[id] : [])) if (it && typeof it.node === 'string') it.node = q(it.node);
    function itemEl(it) {
      if (it.title) return el('div', 'shm-t', typeof it.title === 'function' ? it.title() : it.title);
      if (it.node) { const n = q(it.node); if (!n) return null; const w = el('div', 'shm-node'); w.appendChild(n); if (n.hidden) n.hidden = false; return w; }
      const tg = it.click ? q(it.click) : null; if (it.click && !tg) return null;
      const b = el('button', 'shm-it' + (it.pri ? ' pri' : '')); b.type = 'button';
      const lab = () => it.label ? (typeof it.label === 'function' ? it.label() : it.label) : (tg ? (tg.getAttribute('aria-label') && !tg.textContent.trim() ? tg.getAttribute('aria-label') : tg.textContent.trim()) : '');
      b.innerHTML = ''; b.appendChild(el('span', 'ic', it.icon || '•')); const sp = el('span'); sp.textContent = lab(); if (it.hint) sp.appendChild(el('small', null, typeof it.hint === 'function' ? it.hint() : it.hint)); b.appendChild(sp);
      b.onclick = async () => {
        close();
        try {
          if (it.run) await it.run();
          else if (tg) { if (tg.tagName === 'LABEL') { const inp = tg.querySelector('input'); (inp || tg).click(); } else tg.click(); }
        } catch (e) { console.error('[sh-core] menú', e); alert(e.message || e); }
      };
      b._upd = () => { const t = lab(); sp.firstChild.nodeValue = t; b.hidden = (it.show && !it.show()) || (tg && tg.disabled && it.hideDisabled); if (tg) b.disabled = !!tg.disabled && !it.ignoreDisabled; };
      return b;
    }
    function build() {
      pn.innerHTML = ''; const t = L();
      const h = el('div', 'shm-h'), hb = el('b', null, (opts.name || (a ? a.name : me))); if (opts.version) hb.appendChild(el('small', null, 'v' + (typeof opts.version === 'function' ? opts.version() : opts.version)));
      const x = el('button', 'shm-x', '✕'); x.type = 'button'; x.setAttribute('aria-label', t.close); x.onclick = close;
      h.appendChild(hb); h.appendChild(x); pn.appendChild(h);
      let saved = null; try { saved = localStorage.getItem(KEY); } catch (e) {}
      for (const [id, ic] of SECS) {
        let items = [];
        if (id === 'apps') {
          if (opts.apps === false) continue;
          const ap = opts.apps || {};
          if (ap.provide) items.push({ icon: '➜', label: t.send, hint: ap.sendHint || t.sendH, run: async () => { const its = await ap.provide(); if (!its || !its.length) { alert((opts.lang && opts.lang() === 'en') ? 'Nothing to send.' : 'No hay nada que enviar.'); return; } ui.sendSheet({ from: me, kinds: ap.kinds || its.map(i => i.kind || 'pad'), count: its.length, getItems: async () => its }); } });
          if (ap.accept) items.push({ icon: '⬅', label: () => t.recv + (inboxN ? ' (' + inboxN + ')' : ''), hint: () => inboxN ? t.recvH : t.recv0, run: async () => { if (!await ui.receiveSheet(me, async l => { const ok = await ap.accept(l); setTimeout(refresh, 300); return ok; })) alert(t.recv0); } });
          (ap.extra || []).forEach(i => items.push(i));
          items.push({ icon: '↗', label: t.openApp, run: () => openPicker() });
          if (D && D.openFolder) items.push({ icon: '📂', label: t.folder, run: () => D.openFolder() });
        } else if (id === 'datos') {
          if (!OWN[me]) continue;
        } else if (id === 'ayuda') {
          items = (opts.ayuda || []).slice();
          if (opts.guide) items.unshift({ icon: '📖', label: t.guide, run: opts.guide });
          if (opts.report) items.push({ icon: '⚠', label: t.report, hint: t.reportH, run: opts.report });
        } else items = (opts[id] || []).slice();
        if (id === 'proyecto' && G.SH && G.SH.cloud) items.push({ icon: '☁', label: () => G.SH.cloud.label(), hint: () => G.SH.cloud.hint(), run: () => G.SH.cloud.sheet() });   // 1.9.0
        const els = id === 'datos' ? [] : items.map(itemEl).filter(Boolean);
        if (id !== 'datos' && !els.length) continue;
        const d = el('details'); d.dataset.sec = id; if (saved === id) d.open = true;
        const sm = el('summary'); sm.appendChild(el('span', 'ic', ic)); const nm = el('span', null, t[id]); nm.appendChild(el('small', null, t[id + 'S'])); sm.appendChild(nm); d.appendChild(sm);
        const inn = el('div', 'shm-in'); d.appendChild(inn);
        if (id === 'datos') backup.rows(me, inn); else els.forEach(e => inn.appendChild(e));
        d.addEventListener('toggle', () => { if (!d.open) return; try { localStorage.setItem(KEY, id); } catch (e) {} pn.querySelectorAll('details').forEach(o => { if (o !== d) o.open = false; }); });
        pn.appendChild(d);
      }
      pn.appendChild(el('div', 'shm-foot', (a ? a.name : me) + (opts.version ? ' ' + (typeof opts.version === 'function' ? opts.version() : opts.version) : '') + ' · sh-core ' + VERSION + ' · By SampledHead'));
    }
    function refreshItems() { pn.querySelectorAll('.shm-it').forEach(b => b._upd && b._upd()); }
    function openPicker() {
      const { sh, close: c2 } = sheet(L().openApp);
      APPS.filter(x => x.id !== me && (!SUITE || SUITE.has(x.id)) && (!AND || AND.hasApp(x.id))).forEach(x => {
        const row = el('div', 'shc-row'), info = el('div'); info.appendChild(el('b', null, x.name)); info.appendChild(el('small', null, x.desc));
        const b = el('button', 'shc-b pri', '↗'); b.onclick = () => { c2(); open(x.id); }; row.appendChild(info); row.appendChild(b); sh.appendChild(row);
      });
      const foot = el('div', 'shc-foot'), c = el('button', 'shc-b', L().close); c.onclick = c2; foot.appendChild(c); sh.appendChild(foot);
    }
    function paintBtn() {
      if (!btn) return; let i = btn.querySelector('.shm-badge');
      if (inboxN) { if (!i) { i = el('i', 'shm-badge'); btn.appendChild(i); } i.textContent = inboxN; } else if (i) i.remove();
    }
    async function refresh() { if (opts.apps === false || !(opts.apps && opts.apps.accept)) return; try { inboxN = (await bridge.inbox(me)).length; } catch (e) { inboxN = 0; } paintBtn(); refreshItems(); }
    let built = false;
    function openM(sec) {
      build(); built = true;   // se rehace cada vez: textos ya traducidos por la app y estados al día
      refreshItems(); ov.classList.add('on'); try { opts.onOpen && opts.onOpen(); } catch (e) {}
      if (sec) pn.querySelectorAll('details').forEach(d => d.open = d.dataset.sec === sec);
      if (!pn.querySelector('details[open]')) { const f = pn.querySelector('details'); if (f) f.open = true; }
      document.addEventListener('keydown', escK);
      refresh();
    }
    function close() { ov.classList.remove('on'); document.removeEventListener('keydown', escK); }
    const escK = e => { if (e.key === 'Escape') close(); };
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    if (btn) {
      btn.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); openM(); }, true);   // sustituye a lo que hiciera antes ese botón
      if (!opts.keepLabel) { btn.textContent = '☰'; btn.setAttribute('aria-label', L().menu); btn.title = L().menu; }
    }
    function watch() { if (opts.apps && opts.apps.accept) bridge.watch(me, async items => { inboxN = items.length; paintBtn(); if (opts.apps.autoOpen !== false) await ui.receiveSheet(me, async l => { const ok = await opts.apps.accept(l); setTimeout(refresh, 300); return ok; }, items); }); }
    function adoptDock(d) {
      if (ui._dockBtn) { ui._dockBtn.remove(); ui._dockBtn = null; }
      if (opts.apps === false) return;
      opts.apps = Object.assign({}, opts.apps || {}, { kinds: d.kinds, sendHint: d.sendHint, provide: d.backupOnly ? null : d.provide, accept: d.backupOnly ? null : d.accept, autoOpen: d.autoOpen });
      watch(); refresh();
    }
    const M = { open: openM, close, refresh, el: ov, adoptDock };
    ui._menu = M; if (G.SH && G.SH.cloud) { G.SH.cloud.start(me); G.SH.cloud.on(refreshItems); }
    watch();
    if (ui._dockOpts) adoptDock(ui._dockOpts);
    refresh();
    return M;
  };

  /* ---------- 1.6.0: Melodee (firmware alternativo de la MPC Sample) conectada por USB-C ----------
     Mientras Melodee está en marcha la MPC es una página web en http://192.168.155.1 (o http://melodee.local):
     GET /status · GET /list?path= · POST /mkdir?path=&name= · POST /upload?path=&name= (cuerpo = el archivo).
     La web de github.io no puede llamarla (http sin cifrar y sin CORS): lo hacen el programa de escritorio (shDesktop.net)
     y las apps Android (SHNet). Subir nunca sustituye nada: si el nombre ya existe, Melodee pone otro. */
  const netWait = new Map();
  G.__shNetEv = function (id, status, b) {
    const r = netWait.get(id); if (!r) return; netWait.delete(id);
    let text = '', u = null; try { const bin = atob(b || ''); u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); text = new TextDecoder().decode(u); } catch (e) { }
    r({ status, text, bytes: u });
  };
  const melodee = {
    HOSTS: ['192.168.155.1', 'melodee.local'], host: null,
    can() { return !!(D && D.net && D.net.req) || !!(G.SHNet && G.SHNet.begin); },
    howTo: 'Desde el navegador no se puede enviar directo a Melodee. Usa el programa SampledHead (Mac/Windows) o la app de Android, '
      + 'o descarga el zip, abre http://melodee.local con la MPC conectada por USB-C (pestaña Files) y súbelo, o cópialo en la tarjeta SD.',
    _raw(method, url, bytes) {
      if (D && D.net && D.net.req) return D.net.req(method, url, bytes || null);
      if (G.SHNet && G.SHNet.begin) return new Promise(res => {
        const id = G.SHNet.begin(method, url); if (id < 0) return res({ status: -1, text: 'dirección no permitida' });
        if (bytes) { const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); for (let i = 0; i < u.length; i += 393216) G.SHNet.chunk(id, b64(u.subarray(i, i + 393216))); }
        netWait.set(id, res); G.SHNet.end(id);
      });
      return Promise.resolve({ status: -1, text: 'sin conexión directa (navegador)' });
    },
    async req(method, path, q, bytes) {
      const qs = q ? '?' + Object.keys(q).map(k => k + '=' + encodeURIComponent(q[k])).join('&') : '';
      const hosts = this.host ? [this.host].concat(this.HOSTS.filter(h => h !== this.host)) : this.HOSTS;
      let last = null;
      for (const h of hosts) {
        const r = await this._raw(method, 'http://' + h + path + qs, bytes);
        if (r && r.status > 0) { this.host = h; try { r.json = JSON.parse(r.text); } catch (e) { } return r; }
        last = r;
      }
      throw new Error('No se encuentra Melodee: conecta la MPC Sample por USB-C con Melodee en marcha (' + (last && last.text || 'sin respuesta') + ')');
    },
    async status() { const r = await this.req('GET', '/status'); if (r.status !== 200) throw new Error('Melodee contesta ' + r.status); return r.json || {}; },
    async list(path) { const r = await this.req('GET', '/list', { path: path || '' }); return r.status === 200 && r.json ? r.json.entries || [] : null; },
    /* 1.8.2 (MPC-Head): un archivo de la tarjeta en bytes (GET /file?path=) */
    async get(path) {
      const r = await this.req('GET', '/file', { path: path });
      if (r.status !== 200) throw new Error('No se pudo leer ' + path + ' (' + r.status + ' ' + (r.json && r.json.error || r.text || '').slice(0, 80) + ')');
      if (r.bytes) return r.bytes instanceof Uint8Array ? r.bytes : new Uint8Array(r.bytes);
      return new TextEncoder().encode(r.text || '');
    },
    async mkdirs(path) {
      let cur = '';
      for (const part of String(path).split('/').filter(Boolean)) {
        const r = await this.req('POST', '/mkdir', { path: cur, name: part });
        if (r.status !== 200 && r.status !== 409) throw new Error('No se pudo crear la carpeta ' + (cur ? cur + '/' : '') + part + ' (' + r.status + ' ' + (r.json && r.json.error || r.text || '').slice(0, 80) + ')');
        cur = cur ? cur + '/' + part : part;
      }
      return cur;
    },
    async upload(folder, name, data) {
      const r = await this.req('POST', '/upload', { path: folder, name }, data);
      if (r.status !== 200) throw new Error('No se pudo subir ' + name + ' (' + r.status + ' ' + (r.json && r.json.error || r.text || '').slice(0, 80) + ')');
      return (r.json && r.json.name) || name;
    },
    /* nombre libre en una carpeta (para no mezclar con lo que ya hay): «base», «base 2»… mirando también «base_[ProjectData]» */
    async freeName(folder, base, exts) {
      const e = await this.list(folder).catch(() => null), have = new Set((e || []).map(x => String(x.name || x).toLowerCase()));
      exts = exts || [''];
      for (let k = 1; k < 500; k++) { const n = k === 1 ? base : base + ' ' + k; if (!exts.some(x => have.has((n + x).toLowerCase()))) return n; }
      return base + ' ' + Date.now();
    },
    /* files: [{name:'sub/carpeta/archivo.wav', data:Uint8Array}] dentro de «folder» (se crean las carpetas) */
    async send(folder, files, onProg) {
      await this.status();
      const made = new Set(), out = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i], parts = f.name.split('/'), nm = parts.pop(), dir = [folder].concat(parts).filter(Boolean).join('/');
        if (!made.has(dir)) { await this.mkdirs(dir); made.add(dir); }
        if (onProg) onProg(i, files.length, nm);
        out.push(dir + '/' + await this.upload(dir, nm, f.data));
      }
      if (onProg) onProg(files.length, files.length, '');
      return out;
    }
  };

  /* ---------- 1.7.0: audio desde YouTube, SoundCloud, Bandcamp y otras webs ----------
     Programa de escritorio: yt-dlp (shDesktop.media, se instala solo). App Android: NewPipeExtractor (window.SHMedia: YouTube,
     SoundCloud, Bandcamp, PeerTube). En la web no se puede (YouTube no deja leer su audio desde otra web): `howTo`.
     fromUrl(url, onProg({frac,text})) → {name, data:ArrayBuffer, ext}. Los enlaces directos a un archivo se bajan con fetch. */
  const mediaWait = new Map();
  G.__shMediaEv = function (id, kind, a, b) {
    const w = mediaWait.get(id); if (!w) return;
    if (kind === 'prog') { if (w.prog) try { w.prog({ frac: a, text: b }); } catch (e) { } return; }
    mediaWait.delete(id);
    if (kind === 'done') w.res(a); else w.rej(new Error(a || 'No se pudo bajar el audio'));
  };
  const media = {
    can() { return !!(D && D.media && D.media.get) || !!(G.SHMedia && G.SHMedia.start); },
    where() { return D && D.media ? 'desktop' : G.SHMedia ? 'android' : 'web'; },
    sites() { return this.where() === 'android' ? 'YouTube, SoundCloud, Bandcamp y PeerTube' : this.where() === 'desktop' ? 'YouTube, SoundCloud, Bandcamp, Vimeo, archive.org, Mixcloud y más de mil webs' : ''; },
    hint() {
      const w = this.where();
      return w === 'desktop' ? 'Pega un enlace de YouTube, SoundCloud, Bandcamp, Vimeo, archive.org… o un enlace directo a un archivo. La primera vez se instala yt-dlp (unos 40 MB).'
        : w === 'android' ? 'Pega un enlace de YouTube, SoundCloud, Bandcamp o PeerTube, o un enlace directo a un archivo de audio.'
        : 'En el navegador solo valen enlaces directos a un archivo (y si el servidor lo permite). YouTube, SoundCloud, Bandcamp…: en el programa SampledHead (Windows/Mac) o la app de Android.';
    },
    howTo: 'Desde el navegador solo se pueden cargar enlaces directos a un archivo de audio. Para YouTube, SoundCloud, Bandcamp y otras webs usa el programa SampledHead (Windows/Mac) o la app de Android.',
    /* ¿es un enlace directo a un archivo de audio o vídeo? */
    isDirect(url) { try { return /\.(wav|wave|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff|webm|mp4|caf)$/i.test(new URL(url).pathname); } catch (e) { return false; } },
    /* Caja «Cargar enlace» lista para usar: el audio bajado entra por el <input type=file> de la app (target), como un archivo
       elegido a mano. opts: {target:'#file', status:fn(texto), label, done:fn(nombre)} */
    box(el, opts) {
      if (typeof el === 'string') el = document.querySelector(el); if (!el) return;
      opts = opts || {};
      el.innerHTML = '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input type="url" class="sh-url-in" placeholder="https://youtube.com/… o https://…/audio.mp3" aria-label="Enlace al audio" style="flex:1;min-width:180px">'
        + '<button type="button" class="sh-url-go">' + (opts.label || '🔗 Cargar enlace') + '</button></div><div class="sh-url-msg" style="font-size:12px;opacity:.75;margin-top:4px"></div>';
      const inp = el.querySelector('.sh-url-in'), go = el.querySelector('.sh-url-go'), msg = el.querySelector('.sh-url-msg');
      const say = t => { msg.textContent = t; if (opts.status) try { opts.status(t); } catch (e) { } };
      msg.textContent = this.hint();
      const run = async () => {
        const url = inp.value.trim(); if (!url) return; go.disabled = true;
        try {
          const r = await this.fromUrl(url, p => say(p.text || 'Descargando…'));
          const ext = (r.ext || 'm4a').replace(/[^a-z0-9]/gi, '') || 'm4a', type = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', opus: 'audio/ogg', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac' }[ext.toLowerCase()] || 'audio/mp4';
          const f = new File([r.data], String(r.name || 'enlace').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) + '.' + ext, { type });
          say('Cargado: ' + r.name); try { report.step('Enlace cargado: ' + r.name + ' (' + ext + ')'); } catch (e) { }
          if (opts.target) ui.feedInput(opts.target, f); if (opts.done) opts.done(f, r);
        } catch (e) { say('No se pudo cargar: ' + (e && e.message || e)); try { report.step('Enlace: ' + (e && e.message || e)); } catch (x) { } }
        finally { go.disabled = false; }
      };
      go.onclick = run; inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
    },
    async fromUrl(url, onProg) {
      url = String(url || '').trim(); let u; try { u = new URL(url); } catch (e) { throw new Error('El enlace no es válido'); }
      const prog = (f, t) => { if (onProg) try { onProg({ frac: f, text: t }); } catch (e) { } };
      if (this.isDirect(url) || !this.can()) {
        try {
          prog(0, 'Descargando…'); const r = await fetch(url); if (!r.ok) throw new Error('el servidor respondió ' + r.status);
          const ct = (r.headers.get('content-type') || '').toLowerCase(); if (ct && !/^(audio|video)\/|octet-stream|application\/ogg/.test(ct)) throw new Error('no es un archivo de audio (' + ct.split(';')[0] + ')');
          const data = await r.arrayBuffer(); prog(1, 'Listo');
          return { name: decodeURIComponent(u.pathname.split('/').pop() || u.hostname).replace(/\.[^.]+$/, '') || u.hostname, data, ext: (u.pathname.split('.').pop() || '').toLowerCase() };
        } catch (e) { if (!this.can()) throw new Error(this.isDirect(url) ? 'No se pudo cargar: el servidor no deja bajarlo desde otra web (CORS). Descárgalo y cárgalo como archivo.' : this.howTo); }
      }
      if (D && D.media) { const r = await D.media.get(url, p => prog(p.frac, p.text)); return { name: r.name, data: r.data, ext: r.ext }; }
      const id = G.SHMedia.start(url); if (id < 0) throw new Error('No se pudo empezar la descarga');
      const info = await new Promise((res, rej) => mediaWait.set(id, { res, rej, prog: p => prog(p.frac, p.text) }));
      const j = typeof info === 'string' ? JSON.parse(info) : info, out = new Uint8Array(j.size); let off = 0;
      try {
        while (off < j.size) {
          const b = G.SHMedia.read(id, off, 524288); if (!b) throw new Error('lectura cortada');
          const bin = atob(b); for (let i = 0; i < bin.length; i++) out[off + i] = bin.charCodeAt(i); off += bin.length;
          prog(0.97 + 0.03 * off / j.size, 'Pasando el audio a la app…');
        }
      } finally { try { G.SHMedia.free(id); } catch (e) { } }
      prog(1, 'Listo');
      return { name: j.name, data: out.buffer, ext: j.ext };
    }
  };

  G.SH = Object.assign(G.SH || {}, {
    core: VERSION, _pack: packItem, _unpack: unpackItem, APPS, app: appById, isDesktop: !!D, isAndroid: !!AND || !!SUITE, isSuite: !!SUITE, desktop: D, platform: D ? (D.platform || 'desktop') : (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'mobile' : 'web'),
    bridge, open, models, engine, ui, backup, report, melodee, media, wav: { encode, decode },
    toFile: it => ui.toFile(it), feedInput: (i, f) => ui.feedInput(i, f)
  });
})(typeof window !== 'undefined' ? window : self);

/* sh-cloud.js — guardar y sincronizar en Google Drive, igual en todas las apps de Sampled Head (v1.0.0, 24-12-2026)
 * Se edita SOLO aquí. `node sh-core/sync.js` lo pega al final de sh-core.js y lo copia suelto a PocketHead y Pop!Pads.
 *
 * Reglas:
 *  · Primero se guarda en el dispositivo, como siempre; la subida va después y, sin conexión, espera su turno.
 *  · Nunca se pierde nada: si un proyecto cambió en dos sitios, se quedan los dos («Nombre (copia)»). Borrar aquí no borra
 *    en Drive (se pregunta) y lo que se borra en Drive va a su papelera (30 días).
 *  · Permiso drive.file: solo se ven los archivos que crean estas apps, no el resto del Drive.
 *  · Los audios de más de 64 KB van aparte, por su huella SHA-256: cambiar un proyecto no vuelve a subir sus audios.
 *
 * En Drive: SampledHead/<App>/<Nombre>.shnube · SampledHead/<App>/Exportaciones/… · SampledHead/Audios de los proyectos/<huella>
 * Archivo .shnube: «SHNUBE1\n» + u32 LE (largo del JSON) + JSON + binarios pequeños seguidos.
 * Para saber qué ha cambiado no hace falta tocar cada app: se vigilan put, delete y get de sus almacenes (SPEC).
 */
(function (G) {
  'use strict';
  if (!G.document || !G.indexedDB || (G.SH && G.SH.cloud)) return;
  const VERSION = '1.0.0';
  const WEB_CLIENT = '656045340604-h9bba3a69lq0pqnrg7rbmfug4dm06bd0.apps.googleusercontent.com';
  const SITE = 'https://sampledhead-dot.github.io', PAGE = SITE + '/SH-apps/drive.html';
  const LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname), TEST = LOCAL ? G.SH_CLOUD_TEST || null : null;   // solo para las pruebas en local
  const API = TEST ? TEST.api : 'https://www.googleapis.com';
  const D = G.shDesktop || null, AD = !D && G.SHDrive && typeof G.SHDrive.token === 'function' ? G.SHDrive : null;
  const INLINE = 65536, CHUNK = 8 * 1048576, BORN = Date.now();
  const EN = () => /^en/i.test(document.documentElement.lang || ''), L = (es, en) => EN() ? en : es;

  /* ---------------- Qué guarda cada app ----------------
   * c: colección · db/st: base y almacén · kp: keyPath del almacén (null si la clave va aparte) · stores: almacenes que tiene que haber
   * ok(k): ¿esta clave es un proyecto? · title(k, v) · key(k, title): clave para una copia · parts(k, v): lo que cuelga de él [[almacén, clave]]
   * owner(st, k): a qué proyecto pertenece una clave de otro almacén · ls: listas propias de localStorage que se suman entre dispositivos */
  const pre = k => { const m = /^(proj|bass|keys):/.exec(k); return m ? m[0] : ''; };
  const byName = { title: (k, v) => String((v && v.name) || k), key: (k, t) => t };
  const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const byId = { title: (k, v) => String((v && (v.name || v.title)) || k), key: newId };
  const all = k => k != null;
  const SPEC = {
    sampler: { name: 'SampledHead App', ls: ['sh_scenes'], cols: [{ c: 'kits', db: 'sampler', st: 'kits', kp: null, stores: { kits: null },
      ok: k => typeof k === 'string' && k !== 'proj:__auto__' && !/^gen:/.test(k), title: k => k.slice(pre(k).length), key: (k, t) => pre(k) + t,
      kind: k => ({ 'proj:': L('Proyecto', 'Project'), 'bass:': L('Bajo', 'Bass'), 'keys:': L('Teclas', 'Keys') })[pre(k)] || 'Kit' }] },
    editor: { name: 'SampledHead Editor', ls: ['shed.mine'], cols: [Object.assign({}, byName, { c: 'proj', db: 'shed-projects', st: 'meta', kp: 'name', stores: { meta: 'name', data: null }, ok: all, parts: k => [['data', k]], owner: (s, k) => k })] },
    crazyhead: { name: 'CrazyHead', ls: ['glitchhead.userPresets'], cols: [Object.assign({}, byName, { c: 'proj', db: 'crazyhead', st: 'proj', kp: null, stores: { aud: null, proj: null }, ok: all })] },
    fuzzhead: { name: 'FuzzHead', ls: ['fuzzhead-user-presets'], cols: [] },
    glitchhead: { name: 'GlitchHead', ls: ['glitchhead.userPresets'], cols: [] },
    tuner: { name: 'TunerHead', ls: [], cols: [] },
    tonopad: { name: 'TonoPad', ls: [], cols: [
      Object.assign({}, byId, { c: 'proj', db: 'tonopad', st: 'projects', kp: 'id', stores: { projects: 'id', audio: null, inst: 'id' }, ok: all, parts: k => [['audio', k], ['audio', k + '#s']], owner: (s, k) => String(k).replace(/#s$/, '') }),
      Object.assign({}, byId, { c: 'inst', db: 'tonopad', st: 'inst', kp: 'id', stores: { projects: 'id', audio: null, inst: 'id' }, ok: all, kind: () => L('Instrumento', 'Instrument') })] },
    chuleta: { name: 'Chuleta Beat', ls: ['chuleta.notes', 'chuleta404.pinned'], cols: [] },
    spb: { name: 'Sample Pack Builder', ls: [], cols: [Object.assign({}, byName, { c: 'proj', db: 'spb-projects', st: 'p', kp: 'name', stores: { p: 'name' }, ok: all })] },
    splive: { name: 'SP Live Head', ls: [], cols: [Object.assign({}, byId, { c: 'proj', db: 'splivehead', st: 'projects', kp: 'id', stores: { projects: 'id' }, ok: all })] },
    mpchead: { name: 'MPC-Head', ls: [], cols: [Object.assign({}, byId, { c: 'proj', db: 'mpchead', st: 'projects', kp: 'id', stores: { projects: 'id' }, ok: all })] },
    darkhead: { name: 'DarkHead', ls: ['darkhead.lib', 'darkhead.rep'], cols: [{ c: 'proj', db: 'darkhead', st: 'projects', kp: null, stores: { projects: null, packs: null }, ok: k => typeof k === 'string' && k.startsWith('p:'),
      title: k => k.slice(2), key: (k, t) => 'p:' + t, name: (v, t) => { if (v && v.S) v.S = Object.assign({}, v.S, { name: t }); },
      parts: (k, v) => { const S = v && v.S || {}, ids = new Set(); if (S.ref && S.ref.id) ids.add(S.ref.id); (S.voces || []).forEach(x => x && x.id && ids.add(x.id)); return [...ids].map(i => ['projects', 'ref:' + i]); } }] },
    pockethead: { name: 'PocketHead', ls: ['pockethead.library'], cols: [] },
    poppads: { name: 'Pop!Pads', ls: [], cols: [Object.assign({}, byId, { c: 'song', db: 'poppads-canciones', st: 'songs', kp: 'id', stores: { songs: 'id', recs: 'id' }, ok: all, kind: () => L('Canción', 'Song') })] }
  };
  const TIMES = ['ts', 't', 'saved', 'savedAt', 'date'];   // la hora de guardado no cuenta como cambio
  const colOf = (app, c) => SPEC[app] && SPEC[app].cols.find(x => x.c === c);
  const kindOf = (col, k) => col.kind ? col.kind(k) : L('Proyecto', 'Project');

  /* ---------------- utilidades ---------------- */
  const enc8 = new TextEncoder(), dec8 = new TextDecoder(), wait = ms => new Promise(r => setTimeout(r, ms));
  const hex = ab => { const u = new Uint8Array(ab); let s = ''; for (const b of u) s += (b < 16 ? '0' : '') + b.toString(16); return s; };
  const sha = async u => hex(await crypto.subtle.digest('SHA-256', u));
  const req = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
  const done = tx => new Promise((ok, ko) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => ko(tx.error || new Error(L('No se pudo guardar (¿falta espacio?)', 'Could not save (no space left?)'))); });
  const fail = (code, msg) => Object.assign(new Error(msg || code), { code });
  const TA = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView'];
  async function enc(v, bins) {
    if (v === undefined) return { __u: 1 }; if (v === null) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : { __n: String(v) };
    if (typeof v !== 'object') return v;
    if (v instanceof ArrayBuffer) { bins.push(new Uint8Array(v)); return { __b: bins.length - 1 }; }
    if (ArrayBuffer.isView(v)) { bins.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return { __t: v.constructor.name, __b: bins.length - 1 }; }
    if (v instanceof Blob) { bins.push(new Uint8Array(await v.arrayBuffer())); return { __blob: v.type || '', __b: bins.length - 1, __name: v.name || null }; }
    if (v instanceof Date) return { __date: v.getTime() };
    if (v instanceof Map) return { __map: await enc([...v.entries()], bins) };
    if (v instanceof Set) return { __set: await enc([...v.values()], bins) };
    if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await enc(x, bins)); return o; }
    const o = {}; for (const k of Object.keys(v)) { const x = v[k]; if (typeof x !== 'function') o[k] = await enc(x, bins); } return o;
  }
  function dec(v, bins) {
    if (v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(x => dec(x, bins));
    if (v.__u) return undefined; if (v.__n) return Number(v.__n);
    if (v.__b != null) {
      const u = bins[v.__b], ab = () => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
      if (v.__t) return v.__t === 'DataView' ? new DataView(ab()) : new (TA.includes(v.__t) ? G[v.__t] : Uint8Array)(ab());
      if (v.__blob != null) return v.__name ? new File([u], v.__name, { type: v.__blob }) : new Blob([u], { type: v.__blob });
      return ab();
    }
    if (v.__date != null) return new Date(v.__date);
    if (v.__map) return new Map(dec(v.__map, bins)); if (v.__set) return new Set(dec(v.__set, bins));
    const o = {}; for (const k of Object.keys(v)) o[k] = dec(v[k], bins); return o;
  }

  /* ---------------- bases de datos ---------------- */
  let mine = 0;   // >0: es esta pieza quien lee o escribe, no la app
  const own = f => { mine++; try { return f(); } finally { mine--; } };
  function openDb(name, stores) {
    const names = Object.keys(stores), make = d => names.forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, stores[s] ? { keyPath: stores[s] } : undefined); });
    return new Promise((ok, ko) => {
      const go = v => { const r = v ? indexedDB.open(name, v) : indexedDB.open(name), t = setTimeout(() => ko(new Error(L('La base de datos está ocupada: cierra las otras pestañas de esta app', 'Database busy: close the other tabs of this app'))), 8000);
        r.onupgradeneeded = () => make(r.result); r.onerror = () => { clearTimeout(t); ko(r.error); };
        r.onsuccess = () => { clearTimeout(t); const d = r.result; if (names.some(s => !d.objectStoreNames.contains(s))) { const nv = d.version + 1; d.close(); return go(nv); } d.onversionchange = () => d.close(); ok(d); }; };
      go(0);
    });
  }
  async function exists(name) { try { return !indexedDB.databases || (await indexedDB.databases()).some(d => d.name === name); } catch (e) { return true; } }
  let sdbP = null; const sdb = () => sdbP || (sdbP = openDb('sh-cloud', { st: 'id', blob: null, meta: null, out: 'id' }).catch(e => { sdbP = null; throw e; }));
  async function sget(s, k) { const d = await sdb(); return req(d.transaction(s).objectStore(s).get(k)); }
  async function sall(s) { const d = await sdb(); return req(d.transaction(s).objectStore(s).getAll()); }
  async function sput(s, v, k) { const d = await sdb(), tx = d.transaction(s, 'readwrite'), p = done(tx); if (k === undefined) tx.objectStore(s).put(v); else tx.objectStore(s).put(v, k); return p; }
  async function sdel(s, k) { const d = await sdb(), tx = d.transaction(s, 'readwrite'), p = done(tx); tx.objectStore(s).delete(k); return p; }
  const kid = async (app, c, k) => app + '|' + c + '|' + (await sha(enc8.encode(typeof k + ':' + k))).slice(0, 40);
  // cambia el estado de un proyecto sin pisar lo que haya escrito otra función entre medias
  async function patch(id, o) { const d = await sdb(), tx = d.transaction('st', 'readwrite'), p = done(tx), st = tx.objectStore('st'), cur = await req(st.get(id)); const n = Object.assign({ id }, cur, o); for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k]; st.put(n); await p; return n; }

  /* ---------------- vigilancia: qué guarda, abre o borra la app ---------------- */
  const WATCH = new Map(); for (const app in SPEC) for (const col of SPEC[app].cols) for (const s of [col.st, ...(col.owner ? Object.keys(col.stores).filter(x => x !== col.st && x !== 'inst' && x !== 'projects') : [])]) { const k = col.db + '|' + s; WATCH.set(k, (WATCH.get(k) || []).concat([[app, col, s]])); }
  const touched = new Set();   // lo que la app ha abierto o guardado desde que se cargó esta página
  function note(store, what, key) {
    if (mine || key === undefined || !cfg.on) return; let w; try { w = WATCH.get(store.transaction.db.name + '|' + store.name); } catch (e) { return; } if (!w) return;
    for (const [app, col, s] of w) {
      if (typeof key === 'object') continue; const k = s === col.st ? key : col.owner(s, key); if (!col.ok(k) || (what === 'del' && s !== col.st)) continue;
      kid(app, col.c, k).then(async id => {
        const S = await sget('st', id);
        if (what === 'get') { if (S) { touched.add(id); if (S.seen === false || !(S.used > Date.now() - 36e5)) await patch(id, { seen: true, used: Date.now() }); } return; }
        if (what === 'del') { if (S && !S.gone) { await patch(id, { gone: 'del', dirty: undefined }); if (S.fid) askDel(app, S); } return; }
        const clash = !!(S && S.seen === false && !touched.has(id) && col.key !== newId); touched.add(id);   // guardado encima de una versión que llegó de otro sitio y que nadie abrió aquí
        await patch(id, { app, col: col.c, key: k, dirty: 1, used: Date.now(), seen: true, gone: undefined, clash: clash || (S && S.clash) || undefined }); later(app);
      }).catch(e => console.warn('[nube] aviso', e));
    }
  }
  const OS = G.IDBObjectStore && IDBObjectStore.prototype;
  if (OS && !OS.__shCloud) {
    OS.__shCloud = true; const oPut = OS.put, oDel = OS.delete, oGet = OS.get, kp = (s, v) => typeof s.keyPath === 'string' && v ? v[s.keyPath] : undefined;
    OS.put = function (v, k) { const r = arguments.length > 1 && k !== undefined ? oPut.call(this, v, k) : oPut.call(this, v); try { note(this, 'put', k !== undefined ? k : kp(this, v)); } catch (e) {} return r; };
    OS.delete = function (k) { const r = oDel.call(this, k); try { note(this, 'del', k); } catch (e) {} return r; };
    OS.get = function (k) { const r = oGet.call(this, k); try { note(this, 'get', k); } catch (e) {} return r; };
  }

  if (G.Storage && !Storage.prototype.__shCloud) { const oS = Storage.prototype.setItem; Object.defineProperty(Storage.prototype, '__shCloud', { value: 1 }); Storage.prototype.setItem = function (k, v) { const ch = !mine && cfg.on && me && this === G.localStorage && SPEC[me].ls.includes(k) && this.getItem(k) !== String(v), r = oS.call(this, k, v); if (ch) later(me); return r; }; }

  /* ---------------- ajustes y estado ---------------- */
  const CK = 'sh-cloud.cfg'; let cfg = { on: false, mode: 'both', exp: true };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(CK) || '{}')); } catch (e) {}
  async function loadCfg() { if (D && D.cloud) { try { const c = await D.cloud.cfg(); if (c) Object.assign(cfg, c); } catch (e) {} } else try { Object.assign(cfg, JSON.parse(localStorage.getItem(CK) || '{}')); } catch (e) {} return cfg; }
  async function saveCfg(o) { Object.assign(cfg, o); try { localStorage.setItem(CK, JSON.stringify(cfg)); } catch (e) {} if (D && D.cloud) try { await D.cloud.cfg(cfg); } catch (e) {} emit(); }
  let dev = null; try { dev = localStorage.getItem('sh-cloud.dev'); if (!dev) { dev = Math.random().toString(36).slice(2, 10); localStorage.setItem('sh-cloud.dev', dev); } } catch (e) { dev = 'x' + BORN.toString(36); }
  const devName = () => { const u = navigator.userAgent; return D ? (D.platform === 'mac' ? 'Mac' : D.platform === 'windows' ? 'Windows' : 'Linux') : /iPad/.test(u) ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Mac OS X/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Linux'; };
  const st = { state: 'off', msg: '', n: 0, of: 0, last: 0, err: '' }, subs = new Set();
  const emit = o => { if (o) Object.assign(st, o); subs.forEach(f => { try { f(st); } catch (e) {} }); };
  const can = () => !!(TEST || (D && D.cloud) || AD || location.origin === SITE);
  const why = () => D ? L('Actualiza el programa SampledHead para usar Google Drive.', 'Update the SampledHead program to use Google Drive.') : (G.SHAndroid || G.SHSuite) ? L('Actualiza la app de Android para usar Google Drive.', 'Update the Android app to use Google Drive.') : L('Google Drive funciona en la app web, en Windows, en Mac y en Android; no en este archivo suelto.', 'Google Drive works in the web, Windows, Mac and Android apps, not in this single file.');

  /* ---------------- entrar en Google ---------------- */
  const TK = 'sh-cloud.tok', readTok = () => { try { const t = JSON.parse(localStorage.getItem(TK) || 'null'); return t && t.x > Date.now() + 60000 ? t : null; } catch (e) { return null; } };
  let quietAt = 0, adN = 0; const adWait = new Map();
  G.__shDriveEv = (id, tok, err) => { const f = adWait.get(id); if (f) { adWait.delete(id); f(tok ? { t: tok } : { err }); } };
  function webWait(ms, alive) { const t0 = Date.now(); return new Promise(ok => { const f = () => { const t = readTok(); if (t && t.at >= t0 - 1000) return end(t); if (Date.now() - t0 > ms || (alive && !alive())) return setTimeout(() => end(readTok()), 400); tm = setTimeout(f, 300); }; let tm = setTimeout(f, 300), over = false; const end = t => { if (over) return; over = true; clearTimeout(tm); ok(t); }; }); }
  async function token(ask, bad) {
    if (TEST) return TEST.token;
    if (D && D.cloud) { const r = await D.cloud.token(!!ask, bad || ''); return r || null; }
    if (AD) return new Promise((ok, ko) => { const id = ++adN; adWait.set(id, r => r.t ? ok(r.t) : ask && r.err && r.err !== 'login' ? ko(new Error(r.err)) : ok(null)); AD.token(id, !!ask, bad || ''); });
    if (location.origin !== SITE) return null;
    if (bad) try { const t = readTok(); if (t && t.t === bad) localStorage.removeItem(TK); } catch (e) {}
    const t = readTok(); if (t) return t.t; const hint = cfg.email ? '&hint=' + encodeURIComponent(cfg.email) : '';
    if (ask) {
      const w = G.open(PAGE + '?go=popup' + hint, 'shdrive', 'width=500,height=660'); if (!w) { if (!(navigator.userActivation && navigator.userActivation.isActive)) { emit({ state: 'login' }); throw fail('login'); } if (!confirm(L('El navegador ha bloqueado la ventana de Google. ¿Abrirla en esta misma pestaña? Guarda antes lo que tengas a medias.', 'The browser blocked the Google window. Open it in this tab? Save your work first.'))) return null; location.href = PAGE + '?go=back&back=' + encodeURIComponent(location.href) + hint; return new Promise(() => {}); }
      const r = await webWait(300000, () => !w.closed); return r ? r.t : null;
    }
    if (!cfg.email || Date.now() - quietAt < 600000) return null; quietAt = Date.now();   // renovar sin molestar: Google responde solo si la sesión sigue abierta
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:1px;height:1px;left:-9px;top:-9px;border:0;opacity:0'; f.setAttribute('aria-hidden', 'true'); f.src = PAGE + '?go=quiet' + hint; document.body.appendChild(f);
    const r = await webWait(9000); f.remove(); return r ? r.t : null;
  }

  /* ---------------- Drive ---------------- */
  let tok = null;
  async function call(url, o, tries) {
    o = o || {}; tries = tries || 0; if (!tok) tok = await token(false); if (!tok) throw fail('login');
    let r; try { r = await fetch(/^https?:/.test(url) ? url : API + url, { method: o.method || 'GET', headers: Object.assign({ Authorization: 'Bearer ' + tok }, o.headers || {}), body: o.body }); }
    catch (e) { if (tries < 3 && navigator.onLine !== false) { await wait(800 * 2 ** tries); return call(url, o, tries + 1); } throw fail('offline', L('Sin conexión', 'Offline')); }
    if (r.ok || (o.okay && o.okay.includes(r.status))) return r;
    if (r.status === 401) { const b = tok; tok = null; if (tries < 1) { tok = await token(false, b); if (tok) return call(url, o, tries + 1); } throw fail('login'); }
    let j = null; try { j = await r.json(); } catch (e) {} const why = j && j.error && ((j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.status || '') || '';
    if (r.status === 429 || r.status >= 500 || /rateLimit|backendError/i.test(why)) { if (tries < 5) { await wait(1000 * 2 ** tries + Math.random() * 500); return call(url, o, tries + 1); } }
    if (/storageQuota/i.test(why)) throw fail('full', L('Tu Google Drive está lleno: libera espacio para seguir subiendo', 'Your Google Drive is full'));
    throw Object.assign(fail('http', 'Google Drive ' + r.status + (j && j.error ? ': ' + (j.error.message || why) : '')), { status: r.status });
  }
  const F = 'id,name,size,modifiedTime,createdTime,appProperties,sha256Checksum,webViewLink', FOLDER = 'application/vnd.google-apps.folder';
  const prop = (k, v) => "appProperties has { key='" + k + "' and value='" + v + "' }";
  async function list(q) { const out = []; let p = ''; do { const r = await (await call('/drive/v3/files?spaces=drive&pageSize=1000&orderBy=createdTime&fields=' + encodeURIComponent('nextPageToken,files(' + F + ')') + '&q=' + encodeURIComponent('trashed = false and ' + q) + (p ? '&pageToken=' + encodeURIComponent(p) : ''))).json(); out.push(...(r.files || [])); p = r.nextPageToken || ''; } while (p); return out; }
  const folders = new Map();
  async function folder(tag, name, parent) {
    if (folders.has(tag)) return folders.get(tag);
    const p = (async () => { const f = await list("mimeType = '" + FOLDER + "' and " + prop('sh', 'dir') + ' and ' + prop('dir', tag)); if (f[0]) return f[0].id;
      return (await (await call('/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: parent ? [parent] : undefined, appProperties: { sh: 'dir', dir: tag } }) })).json()).id; })();
    folders.set(tag, p); p.catch(() => folders.delete(tag)); return p;
  }
  const root = () => folder('root', 'SampledHead'), appDir = async app => folder('app-' + app, SPEC[app].name, await root());
  const blobDir = async () => folder('blobs', L('Audios de los proyectos', 'Project audio'), await root()), expDir = async app => folder('exp-' + app, L('Exportaciones', 'Exports'), await appDir(app));
  /* Sube un archivo nuevo (fid vacío) o una versión nueva de uno que ya está, y comprueba la huella */
  async function upload(blob, meta, fid, onP) {
    const q = '?uploadType=' + (blob.size > 4194304 ? 'resumable' : 'multipart') + '&fields=' + encodeURIComponent(F), url = '/upload/drive/v3/files' + (fid ? '/' + fid : '') + q, method = fid ? 'PATCH' : 'POST', type = blob.type || 'application/octet-stream'; let f;
    const whole = async u => { const b = 'shnube' + Math.random().toString(36).slice(2); f = await (await call(u, { method, headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: new Blob(['--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + b + '\r\nContent-Type: ' + type + '\r\n\r\n', blob, '\r\n--' + b + '--']) })).json(); };
    if (blob.size <= 4194304) await whole(url);
    else {
      const loc = (await call(url, { method, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(blob.size) }, body: JSON.stringify(meta) })).headers.get('Location'); 
      if (!loc) await whole(url.replace('uploadType=resumable', 'uploadType=multipart'));   // sin dirección para subir por trozos (algún filtro de red la quita): de una vez
      let at = 0, bad = 0;
      while (!f) {
        const end = Math.min(blob.size, at + CHUNK); let r = null, asked = false;
        try { r = await call(loc, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + at + '-' + (end - 1) + '/' + blob.size }, body: blob.slice(at, end), okay: [308] }, 3); }
        catch (e) { if (e.code === 'login' || e.code === 'full' || ++bad > 5) throw e; await wait(1500 * bad); asked = true; r = await call(loc, { method: 'PUT', headers: { 'Content-Range': 'bytes */' + blob.size }, okay: [308] }); }   // se cortó: se pregunta por dónde iba
        if (r.status === 308) { const g = /-(\d+)$/.exec(r.headers.get('Range') || ''); if (g) at = +g[1] + 1; else if (asked) throw fail('offline', L('La subida se cortó', 'Upload interrupted')); else at = end; if (onP) onP(at / blob.size); } else f = await r.json();
      }
    }
    if (f.sha256Checksum && f.sha256Checksum !== await sha(await blob.arrayBuffer())) throw fail('http', L('La copia de Drive no coincide con la de aquí; se volverá a intentar', 'Drive copy does not match; will retry'));
    if (onP) onP(1); return f;
  }
  const trash = fid => call('/drive/v3/files/' + fid + '?fields=id', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}', okay: [404] });
  const down = async fid => new Uint8Array(await (await call('/drive/v3/files/' + fid + '?alt=media')).arrayBuffer());

  /* ---------------- un proyecto: leerlo, empaquetarlo, escribirlo ---------------- */
  async function readLocal(col, k) {
    const d = await openDb(col.db, col.stores); try {
      const tx = d.transaction(Object.keys(col.stores)), main = await req(own(() => tx.objectStore(col.st).get(k))); if (main === undefined) return null; const parts = [];
      if (col.parts) for (const [s, pk] of col.parts(k, main)) { const v = await req(own(() => tx.objectStore(s).get(pk))); if (v !== undefined) parts.push({ s, k: pk, v }); }
      return { main, parts };
    } finally { d.close(); }
  }
  async function keysOf(col) { if (!await exists(col.db)) return []; const d = await openDb(col.db, col.stores); try { return (await req(d.transaction(col.st).objectStore(col.st).getAllKeys())).filter(k => col.ok(k)); } finally { d.close(); } }
  async function write(col, k, main, parts) {
    const d = await openDb(col.db, col.stores); try { const tx = d.transaction(Object.keys(col.stores), 'readwrite'), p = done(tx);
      own(() => { for (const x of parts) { const s = tx.objectStore(x.s); if (s.keyPath) s.put(x.v); else s.put(x.v, x.k); } const s = tx.objectStore(col.st); if (col.kp) s.put(main); else s.put(main, k); }); await p; } finally { d.close(); }
  }
  async function dropLocal(col, k) {
    const cur = await readLocal(col, k); if (!cur) return; const d = await openDb(col.db, col.stores); let keep = new Set();
    try { if (col.db === 'darkhead') { for (const o of await keysOf(col)) if (o !== k) { const v = await readLocal(col, o); v && v.parts.forEach(x => keep.add(x.k)); } }   // voces que usa otro proyecto
      const tx = d.transaction(Object.keys(col.stores), 'readwrite'), p = done(tx); own(() => { cur.parts.forEach(x => { if (!keep.has(x.k)) tx.objectStore(x.s).delete(x.k); }); tx.objectStore(col.st).delete(k); }); await p; } finally { d.close(); }
  }
  /* huella del contenido (sin la hora de guardado; con body=true, tampoco el nombre) */
  async function pack(app, col, k, cur, body) {
    const bins = [], main = await enc(cur.main, bins), parts = []; for (const x of cur.parts) parts.push({ s: x.s, k: x.k, v: await enc(x.v, bins) });
    const hs = []; for (const b of bins) hs.push(await sha(b)); const m = main && typeof main === 'object' && !Array.isArray(main) && main.__b == null ? Object.assign({}, main) : main;
    if (m !== main) { TIMES.forEach(t => delete m[t]); if (body) { delete m.name; if (col.kp) delete m[col.kp]; if (m.S && col.name) { m.S = Object.assign({}, m.S); delete m.S.name; } } }
    const hash = (await sha(enc8.encode(JSON.stringify([m, parts.map(x => body ? [x.s, x.v] : x), hs])))).slice(0, 40);
    return { bins, hs, main, parts, hash };
  }
  const safe = n => String(n).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim().slice(0, 100) || 'proyecto';
  const cut = (s, n) => { s = String(s); while (enc8.encode(s).length > n) s = s.slice(0, -1); return s; };
  async function push(app, col, k, cur, P, fid, onP) {
    const title = col.title(k, cur.main), big = P.bins.map((b, i) => [b, P.hs[i], b.byteLength > INLINE]), need = big.filter(x => x[2]); let i = 0;
    if (need.length) { const dir = await blobDir(); for (const [b, h] of need) { let id = blobs.get(h); if (!id) { id = (await upload(new Blob([b]), { name: h, parents: [dir], appProperties: { sh: 'blob', h: h.slice(0, 60) } }, null, p => onP && onP((i + p) / (need.length + 1)))).id; blobs.set(h, id); } i++; onP && onP(i / (need.length + 1)); } }
    let off = 0; const inl = [], bins = big.map(([b, h, x]) => { if (x) return { n: b.byteLength, h, f: blobs.get(h) }; const r = { n: b.byteLength, h, o: off }; off += b.byteLength; inl.push(b); return r; });
    const js = enc8.encode(JSON.stringify({ v: 1, app, col: col.c, key: k, title, kind: kindOf(col, k), ts: Date.now(), dev, devName: devName(), hash: P.hash, main: P.main, parts: P.parts, bins })), hd = new Uint8Array(12); hd.set(enc8.encode('SHNUBE1\n')); new DataView(hd.buffer).setUint32(8, js.length, true);
    const meta = { name: safe(title) + '.shnube', appProperties: { sh: 'item', app, col: col.c, kh: (await kid(app, col.c, k)).split('|')[2], hash: P.hash, dev, dn: devName(), t: cut(title, 110), kd: cut(kindOf(col, k), 60) } }; if (!fid) meta.parents = [await appDir(app)];
    const f = await upload(new Blob([hd, js, ...inl]), meta, fid, null); onP && onP(1); return f;
  }
  async function fetchItem(fid, onP) {
    const u = await down(fid); if (dec8.decode(u.subarray(0, 8)) !== 'SHNUBE1\n') throw fail('bad', L('El archivo de Drive está dañado', 'The Drive file is damaged')); const n = new DataView(u.buffer, u.byteOffset).getUint32(8, true), J = JSON.parse(dec8.decode(u.subarray(12, 12 + n))); if (J.v > 1) throw fail('new', L('Se guardó con una versión más nueva: actualiza la app', 'Saved by a newer version: update the app'));
    const base = 12 + n, bins = []; let i = 0;
    for (const b of J.bins) { let x; if (b.o != null) x = u.slice(base + b.o, base + b.o + b.n); else { const id = blobs.get(b.h) || b.f; try { x = await down(id); } catch (e) { if (e.status !== 404) throw e; const f = (await list(prop('sh', 'blob') + ' and ' + prop('h', b.h.slice(0, 60))))[0]; if (!f) throw fail('bad', L('Falta un audio de este proyecto en Drive', 'An audio file of this project is missing in Drive')); x = await down(f.id); } blobs.set(b.h, id); } if (await sha(x) !== b.h) throw fail('bad', L('Un audio llegó dañado; se volverá a intentar', 'Audio arrived damaged; will retry')); bins.push(x); onP && onP(++i / J.bins.length); }
    return { J, main: dec(J.main, bins), parts: J.parts.map(x => ({ s: x.s, k: x.k, v: dec(x.v, bins) })) };
  }
  /* guarda aquí lo que llega con otro nombre, sin tocar lo que hay; si esa misma copia ya está, no la repite */
  async function asCopy(app, col, k, it) {
    const t0 = col.title(k, it.main), have = new Set((await keysOf(col)).map(String)), bh = (await pack(app, col, k, it, true)).hash, titles = new Map(); for (const o of await keysOf(col)) { const v = await readLocal(col, o); if (v) titles.set(col.title(o, v.main), [o, v]); }
    for (let n = 1; n < 500; n++) {
      const t = t0 + (n > 1 ? ' (' + L('copia', 'copy') + ' ' + n + ')' : ' (' + L('copia', 'copy') + ')'), e = titles.get(t); if (e) { if ((await pack(app, col, e[0], e[1], true)).hash === bh) return { k: e[0], t, old: true }; continue; }
      const nk = col.key(k, t); if (have.has(String(nk))) continue; let main = it.main; if (main && typeof main === 'object') { main = Object.assign({}, main); if (col.kp) main[col.kp] = nk; if (typeof main.name === 'string') main.name = t; if (col.name) col.name(main, t); }
      const parts = it.parts.map(x => col.owner && typeof x.k === 'string' && x.k.startsWith(String(k)) ? Object.assign({}, x, { k: nk + x.k.slice(String(k).length) }) : x);
      await write(col, nk, main, parts); return { k: nk, t };
    }
    throw new Error('demasiadas copias');
  }

  /* ---------------- listas propias de localStorage (presets, escenas, notas…): fusión de tres vías ---------------- */
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x), nk = x => isObj(x) ? (x.id != null ? 'i' + x.id : ['n', 'name', 'nombre', 'title', 'k'].map(f => typeof x[f] === 'string' ? 'n' + x[f] : null).find(Boolean) || 'j' + JSON.stringify(x)) : 's' + JSON.stringify(x);
  function merge3(o, a, b) {   // o: de dónde partían los dos · a: lo de aquí · b: lo de Drive
    if (a === undefined) return b; if (b === undefined) return a; const arr = Array.isArray(a) && Array.isArray(b); if (!arr && !(isObj(a) && isObj(b))) return JSON.stringify(a) === JSON.stringify(o) ? b : a;
    const M = x => { const m = new Map(); if (Array.isArray(x)) x.forEach(v => m.set(nk(v), v)); else if (isObj(x)) for (const k in x) m.set(k, x[k]); return m; }, O = M(o), A = M(a), B = M(b), out = new Map(), J = x => x === undefined ? '' : JSON.stringify(x);
    for (const k of new Set([...A.keys(), ...B.keys()])) { const x = A.get(k), y = B.get(k), z = O.get(k);
      if (J(x) === J(y) || J(y) === J(z)) { if (x !== undefined) out.set(k, x); } else if (J(x) === J(z)) { if (y !== undefined) out.set(k, y); }
      else if (x === undefined) out.set(k, y); else { out.set(k, x); if (y !== undefined && (isObj(y) || !arr)) { const cp = s => s + ' (' + L('copia', 'copy') + ')'; if (!arr) { if (isObj(y)) out.set(cp(k), y); } else { const f = ['n', 'name', 'nombre', 'title'].find(q => typeof y[q] === 'string'); if (f) { const c = Object.assign({}, y, { [f]: cp(y[f]) }); if (c.id != null) c.id = c.id + '-c'; out.set(nk(c), c); } } } } }
    return arr ? [...out.values()] : Object.fromEntries(out);
  }
  async function syncLists(app) {
    const keys = SPEC[app].ls; if (!keys.length) return; const S = (await sget('meta', 'ls|' + app)) || { base: {}, prev: {}, at: 0 }, f = (await list(prop('sh', 'list') + ' and ' + prop('app', app)))[0], loc = {}; for (const k of keys) { try { const v = localStorage.getItem(k); if (v != null) loc[k] = JSON.parse(v); } catch (e) {} }
    let rem = null; if (f && (f.appProperties.hash !== S.hash || JSON.stringify(loc) !== JSON.stringify(S.base))) rem = JSON.parse(dec8.decode(await down(f.id))); else if (f) return; if (!f && !Object.keys(loc).length) return;
    const stale = S.at > BORN, base = {}, out = {}; for (const k of keys) base[k] = stale && JSON.stringify(loc[k]) !== JSON.stringify(S.base[k]) ? S.prev[k] : S.base[k]; let got = false; for (const k of keys) { const m = merge3(base[k], loc[k], rem ? rem[k] : undefined); if (m !== undefined) { out[k] = m; if (JSON.stringify(m) !== JSON.stringify(loc[k])) got = true; } }   // stale: la app sigue con la lista de antes en memoria
    if (got) own(() => { for (const k in out) localStorage.setItem(k, JSON.stringify(out[k])); });
    const js = JSON.stringify(out), h = (await sha(enc8.encode(js))).slice(0, 40); if (!f || f.appProperties.hash !== h) await upload(new Blob([js], { type: 'application/json' }), Object.assign({ name: L('Presets y listas', 'Presets and lists') + '.json', appProperties: { sh: 'list', app, hash: h, dev } }, f ? {} : { parents: [await appDir(app)] }), f && f.id);
    await sput('meta', { base: out, prev: got && !stale ? loc : S.prev, at: got ? Date.now() : S.at, hash: h }, 'ls|' + app);
    if (got && app === me) bar(L('Han llegado presets o listas de otro dispositivo', 'Presets or lists arrived from another device'), [[L('Recargar', 'Reload'), () => location.reload()]]);
  }

  /* ---------------- sincronizar ---------------- */
  const blobs = new Map(); let askAt = 0, me = null, busy = null, again = null, tm = 0, t0 = 0;
  async function step(app, col, k, R, S, id, o) {
    const cur = k === undefined ? null : await readLocal(col, k), prog = n => p => emit({ msg: n + (p < 1 ? ' · ' + Math.round(p * 100) + ' %' : '') });
    const link = async (f, h, x) => { await patch(id, Object.assign({ app, col: col.c, key: k, title: cur ? col.title(k, cur.main) : f.appProperties.t, kind: f.appProperties.kd, fid: f.id, hash: h, size: +f.size || 0, mt: f.modifiedTime, from: f.appProperties.dn, dirty: undefined, clash: undefined, gone: undefined, det: undefined, newer: undefined, err: undefined }, x)); };
    const pull = async () => { const nm = R.appProperties.t; emit({ msg: L('Bajando ', 'Downloading ') + nm }); const it = await fetchItem(R.id, prog(L('Bajando ', 'Downloading ') + nm)); if (await kid(app, col.c, it.J.key) !== id) throw fail('bad', 'clave'); await write(col, it.J.key, it.main, it.parts); k = it.J.key; touched.delete(id); await patch(id, { app, col: col.c, key: k, title: it.J.title, kind: R.appProperties.kd, fid: R.id, hash: R.appProperties.hash, size: +R.size || 0, mt: R.modifiedTime, from: R.appProperties.dn, seen: false, dirty: undefined, clash: undefined, gone: undefined, det: undefined, newer: undefined, err: undefined }); o.got++; };
    if (S && S.local && !o.force) return;
    if (!cur) {
      if (!R) { if (S) await sdel('st', id); return; }
      if (o.force) return pull();
      if (S && S.gone) { if (S.hash !== R.appProperties.hash) await patch(id, { hash: R.appProperties.hash, title: R.appProperties.t, mt: R.modifiedTime, from: R.appProperties.dn }); return; }
      if (S && S.fid) return void await patch(id, { gone: 'del' });
      if (cfg.mode === 'cloud') return void await patch(id, { app, col: col.c, title: R.appProperties.t, kind: R.appProperties.kd, fid: R.id, hash: R.appProperties.hash, size: +R.size || 0, mt: R.modifiedTime, from: R.appProperties.dn, gone: 'space' });
      return pull();
    }
    const rh = R && R.appProperties.hash, rnew = R && (!S || !S.hash || rh !== S.hash);
    if (S && S.hash && !S.dirty && !o.full && !o.force) { if (!R) { if (!S.det) await patch(id, { det: 1 }); return; } if (!rnew) return; if (touched.has(id)) { if (!S.newer) { await patch(id, { newer: 1 }); newer(app, col, k, S.title); } return; } return pull(); }
    const P = await pack(app, col, k, cur), chg = !S || !S.hash || P.hash !== S.hash, nm = col.title(k, cur.main);
    if (R && rh === P.hash) return link(R, P.hash);
    if (!R) { if (S && S.fid && !chg && !o.force) return void await patch(id, { det: 1, dirty: undefined }); emit({ msg: L('Subiendo ', 'Uploading ') + nm }); const f = await push(app, col, k, cur, P, null, prog(L('Subiendo ', 'Uploading ') + nm)); o.sent++; return link(f, P.hash, { used: (S && S.used) || Date.now() }); }
    if (!chg) { if (touched.has(id) && !o.force) { if (!S.newer) { await patch(id, { newer: 1, dirty: undefined }); newer(app, col, k, nm); } return; } return pull(); }
    if (rnew || S.clash) {   // cambió en los dos sitios: aquí se queda lo de aquí y lo otro llega como copia
      emit({ msg: L('Guardando las dos versiones de ', 'Keeping both versions of ') + nm }); const it = await fetchItem(R.id), c = await asCopy(app, col, k, it); o.copies.push(c.t);
      const c2 = await readLocal(col, c.k), cid = await kid(app, col.c, c.k), Pc = await pack(app, col, c.k, c2), old = await sget('st', cid); if (!old || !old.fid) { const f = await push(app, col, c.k, c2, Pc, null); await patch(cid, { app, col: col.c, key: c.k, title: c.t, kind: f.appProperties.kd, fid: f.id, hash: Pc.hash, size: +f.size || 0, mt: f.modifiedTime, from: f.appProperties.dn, seen: true }); }
    }
    emit({ msg: L('Subiendo ', 'Uploading ') + nm }); const f = await push(app, col, k, cur, P, R.id, prog(L('Subiendo ', 'Uploading ') + nm)); o.sent++; return link(f, P.hash);
  }
  async function run(app, opt) {
    const o = Object.assign({ got: 0, sent: 0, copies: [], errs: [] }, opt); tok = await token(false); if (!tok) throw fail('login'); folders.clear();
    const items = await list(prop('sh', 'item') + ' and ' + prop('app', app)), R = new Map(), dup = []; for (const f of items) { const id = app + '|' + f.appProperties.col + '|' + f.appProperties.kh; if (R.has(id)) dup.push([id, f]); else R.set(id, f); }
    if (!blobs.size || o.full) { blobs.clear(); for (const f of await list(prop('sh', 'blob'))) if (!blobs.has(f.name)) blobs.set(f.name, f.id); }
    const S = new Map((await sall('st')).filter(x => x.app === app || x.id.startsWith(app + '|')).map(x => [x.id, x])), K = new Map(); for (const col of SPEC[app].cols) for (const k of await keysOf(col)) K.set(await kid(app, col.c, k), k);
    const ids = [...new Set([...K.keys(), ...S.keys(), ...R.keys()])]; let n = 0; emit({ of: ids.length, n: 0 });
    for (const id of ids) { const col = colOf(app, id.split('|')[1]); if (!col) continue; try { await step(app, col, K.get(id), R.get(id), S.get(id), id, o); } catch (e) { if (['login', 'offline', 'full'].includes(e.code)) throw e; console.error('[nube]', id, e); o.errs.push(((S.get(id) || {}).title || (R.get(id) ? R.get(id).appProperties.t : K.get(id))) + ': ' + (e.message || e)); try { await patch(id, { app, err: String(e.message || e) }); } catch (x) {} } emit({ n: ++n }); }
    for (const [id, f] of dup) { const col = colOf(app, f.appProperties.col), m = R.get(id); try { if (col && f.appProperties.hash !== m.appProperties.hash) { const it = await fetchItem(f.id), c = await asCopy(app, col, it.J.key, it); if (!c.old) o.copies.push(c.t); o.more = 1; } await trash(f.id); } catch (e) { console.warn('[nube] repetido', e); } }   // dos dispositivos lo subieron a la vez por primera vez
    await syncLists(app); await sendOut(app);
    if (cfg.mode === 'cloud') for (const s of await sall('st')) if (s.app === app && s.fid && !s.dirty && !s.gone && !s.local && !s.det && !s.err && !touched.has(s.id) && !(s.used > Date.now() - 7 * 864e5)) { const col = colOf(app, s.col); if (!col) continue; const cur = await readLocal(col, s.key); if (cur && (await pack(app, col, s.key, cur)).hash === s.hash) { await dropLocal(col, s.key); await patch(s.id, { gone: 'space' }); } }
    await sput('meta', Date.now(), 'last|' + app); return o;
  }
  async function sync(opt) {
    const app = (opt && opt.app) || me; if (!app || !SPEC[app]) return null; await loadCfg(); if (!cfg.on || !can()) { emit({ state: 'off' }); return null; }
    if (busy) { again = Object.assign(again || {}, opt); return busy; } if (navigator.onLine === false) { emit({ state: 'offline', msg: '' }); return null; }
    busy = (async () => {
      emit({ state: 'sync', msg: L('Mirando tu Drive…', 'Checking your Drive…'), err: '', n: 0, of: 0 }); let r = null;
      const go = async () => { r = await run(app, opt || {}); if (r.more) await run(app, {}); };
      try {
        if (navigator.locks) { let got = false; await navigator.locks.request('sh-cloud-' + app, { ifAvailable: true }, async l => { if (l) { got = true; await go(); } }); if (!got) { emit({ state: 'idle', msg: '' }); return null; } } else await go();
        emit({ state: r.errs.length ? 'error' : 'idle', msg: '', last: Date.now(), err: r.errs.join('\n') });
        if (r.copies.length) bar(L('Había cambios en dos sitios: tienes las dos versiones. La otra se llama «', 'Changed in two places: you have both versions. The other one is «') + r.copies.join('», «') + '»');
        else if (r.got && !(opt && opt.quiet) && !document.querySelector('.shn-bar button.pri')) bar(r.got === 1 ? L('Ha llegado 1 proyecto de Drive', '1 project arrived from Drive') : L('Han llegado ' + r.got + ' proyectos de Drive', r.got + ' projects arrived from Drive'));
        return r;
      } catch (e) { if (e.code === 'login' && Date.now() - askAt > 3e6 && !document.querySelector('.shn-ov')) { askAt = Date.now(); bar(L('Para seguir subiendo a Drive, Google pide que vuelvas a entrar. Mientras, todo se queda guardado aquí.', 'Google needs you to sign in again to keep uploading. Meanwhile, everything stays saved here.'), [[L('Conectar', 'Connect'), async () => { try { if (await connect()) sync({}); } catch (x) { if (x.code !== 'login') alert(x.message || x); } }]]); } if (e.code !== 'login' && e.code !== 'offline') console.error('[nube]', e); emit({ state: e.code === 'login' ? 'login' : e.code === 'offline' ? 'offline' : 'error', msg: '', err: e.code === 'login' || e.code === 'offline' ? '' : e.message || String(e) }); return null; }
      finally { busy = null; tok = null; if (again) { const a = again; again = null; setTimeout(() => sync(a), 300); } }
    })();
    return busy;
  }
  // tras guardar: espera a que se pare de tocar (8 s, 60 s como mucho); al esconder la app, enseguida
  function later(app) { if (app !== me) return; if (!t0) t0 = Date.now(); clearTimeout(tm); tm = setTimeout(() => { t0 = 0; tm = 0; sync({ quiet: true }); }, TEST ? 400 : Math.max(500, Math.min(8000, 60000 - (Date.now() - t0)))); emit(); }

  /* ---------------- exportaciones: una copia de lo que se descarga ---------------- */
  const SKIP = /informe|\.shdatos$|\.log$/i;
  async function keepExport(name, blob) { if (!me || !cfg.on || !cfg.exp || !blob || !blob.size || SKIP.test(name)) return; await sput('out', { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), app: me, name, blob, ts: Date.now() }); later(me); }
  async function sendOut(app) { for (const x of (await sall('out')).filter(q => q.app === app).sort((a, b) => a.ts - b.ts)) { emit({ msg: L('Subiendo ', 'Uploading ') + x.name }); await upload(x.blob, { name: safe(x.name), parents: [await expDir(app)], appProperties: { sh: 'exp', app, dn: devName() } }, null, p => emit({ msg: L('Subiendo ', 'Uploading ') + x.name + ' · ' + Math.round(p * 100) + ' %' })); await sdel('out', x.id); } }
  if (G.HTMLAnchorElement) { const oc = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { try { if (cfg.on && cfg.exp && me && this.hasAttribute('download') && /^blob:/.test(this.href)) { const n = this.getAttribute('download') || 'archivo'; fetch(this.href).then(r => r.blob()).then(b => keepExport(n, b)).catch(() => {}); } } catch (e) {} return oc.apply(this, arguments); }; }

  /* ---------------- interfaz ---------------- */
  const CSS = '.shn-ov{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:100000;display:flex;align-items:flex-end;justify-content:center;font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}@media(min-width:640px){.shn-ov{align-items:center}}' +
    '.shn{box-sizing:border-box;background:#1b1712;color:#f3efe9;width:min(540px,100%);max-height:88vh;max-height:88dvh;overflow:auto;border-radius:16px 16px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));text-align:left}@media(min-width:640px){.shn{border-radius:16px}}.shn *{box-sizing:border-box}' +
    '.shn h3,.shn h4{text-transform:none;letter-spacing:0;font-family:inherit;border:0;padding:0;background:none}.shn h3{margin:0 0 4px;font-size:18px;color:#f3efe9}.shn p{margin:4px 0 10px;font-size:13px;opacity:.85}.shn h4{margin:16px 2px 4px;font-size:13px;opacity:.75;color:#f3efe9}' +
    '.shn-r{display:flex;align-items:center;gap:8px;padding:9px 10px;border-radius:10px;background:#2a241d;margin:5px 0;flex-wrap:wrap}.shn-r>div{flex:1 1 150px;min-width:0}.shn-r b{display:block;font-size:14px;overflow-wrap:anywhere}.shn-r small{display:block;opacity:.72;font-size:12px;overflow-wrap:anywhere}' +
    '.shn button{appearance:none;border:0;border-radius:9px;padding:9px 12px;min-height:40px;font:600 13px system-ui,sans-serif;cursor:pointer;background:#3a3229;color:#f3efe9;margin:0;width:auto;box-shadow:none;text-transform:none;letter-spacing:0}.shn button.pri{background:#d65f00;color:#fff}.shn button:disabled{opacity:.45}.shn button:focus-visible,.shn-bar button:focus-visible{outline:2px solid #ffb27a;outline-offset:2px}' +
    '.shn label{display:flex;gap:10px;align-items:flex-start;padding:8px 10px;border-radius:10px;background:#2a241d;margin:5px 0;font-size:14px;cursor:pointer;color:#f3efe9;text-transform:none;letter-spacing:0}.shn label input{margin:3px 0 0;width:18px;height:18px;flex:none;accent-color:#d65f00}.shn label small{display:block;opacity:.72;font-size:12px}' +
    '.shn-f{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px}.shn-st{padding:10px;border-radius:10px;background:#2a241d;margin:8px 0;font-size:13px;overflow-wrap:anywhere;white-space:pre-line}.shn-st.err{background:#4a1d14}' +
    '.shn-bar{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));margin:auto;max-width:520px;z-index:100001;background:#2a241d;color:#f3efe9;border:1px solid #5a4a38;border-radius:12px;padding:10px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.45)}.shn-bar span{flex:1 1 180px}.shn-bar button{appearance:none;border:0;border-radius:9px;padding:8px 11px;min-height:38px;font:600 13px system-ui;background:#3a3229;color:#f3efe9;cursor:pointer}.shn-bar button.pri{background:#d65f00;color:#fff}@media print{.shn-ov,.shn-bar{display:none!important}}';
  function css() { if (document.getElementById('shn-css')) return; const s = document.createElement('style'); s.id = 'shn-css'; s.textContent = CSS; document.head.appendChild(s); }
  function el(t, c, x) { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  const btn = (x, f, c) => { const b = el('button', c, x); b.type = 'button'; b.onclick = async () => { b.disabled = true; try { await f(b); } catch (e) { console.error('[nube]', e); alert(e.code === 'login' ? L('Conecta Google Drive para seguir.', 'Connect Google Drive to continue.') : e.message || e); } finally { b.disabled = false; } }; return b; };
  function bar(txt, acts, ms) { css(); document.querySelectorAll('.shn-bar').forEach(x => x.remove()); const b = el('div', 'shn-bar'); b.setAttribute('role', 'status'); b.appendChild(el('span', null, txt)); (acts || []).forEach(([t, f], i) => { const q = el('button', i ? '' : 'pri', t); q.type = 'button'; q.onclick = () => { b.remove(); f(); }; b.appendChild(q); }); const x = el('button', null, acts && acts.length ? L('Ahora no', 'Not now') : L('Vale', 'OK')); x.type = 'button'; x.onclick = () => b.remove(); b.appendChild(x); document.body.appendChild(b); setTimeout(() => b.remove(), ms || (acts && acts.length ? 20000 : 9000)); }
  const askDel = (app, S) => bar(L('Has borrado «', 'You deleted «') + (S.title || '') + L('» de este dispositivo. En Drive sigue guardado.', '» from this device. It is still in Drive.'), [[L('Borrarlo también de Drive', 'Delete it from Drive too'), () => act(async () => { await trash(S.fid); await sdel('st', S.id); }).catch(e => alert(e.message))]]);
  const newer = (app, col, k, t) => bar(L('En otro dispositivo hay una versión más nueva de «', 'Another device has a newer version of «') + t + '»', [[L('Traerla', 'Get it'), async () => { touched.delete(await kid(app, col.c, k)); await patch(await kid(app, col.c, k), { newer: undefined }); await sync({ quiet: true }); bar(L('Ya está aquí. Ábrela otra vez desde tus proyectos.', 'It is here. Open it again from your projects.')); }]]);
  // una acción suelta que necesita Drive (con permiso a mano si hace falta)
  async function act(f, quiet) { if (busy) await busy; tok = await token(false) || (quiet ? null : await token(true)); if (!tok) throw fail('login'); try { return await f(); } finally { tok = null; } }
  async function connect() {
    const t = await token(true); if (!t) return false; tok = t; const a = await (await call('/drive/v3/about?fields=' + encodeURIComponent('user(emailAddress,permissionId),storageQuota(limit,usage)'))).json(), acct = a.user && a.user.permissionId || ''; tok = null;
    if (cfg.acct && acct && cfg.acct !== acct) { for (const x of await sall('st')) await sdel('st', x.id); for (const app in SPEC) await sdel('meta', 'ls|' + app); blobs.clear(); }   // otra cuenta: se empieza de cero, sin borrar nada
    await saveCfg({ on: true, email: a.user && a.user.emailAddress || '', acct, quota: a.storageQuota || null }); try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {} return true;
  }
  async function disconnect() { await saveCfg({ on: false }); try { localStorage.removeItem(TK); } catch (e) {} if (D && D.cloud) await D.cloud.out(); if (AD && AD.out) AD.out(); emit({ state: 'off', msg: '', err: '' }); }
  const mb = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', EN() ? '.' : ',') + ' MB', gb = n => (n / 1073741824).toFixed(1).replace('.', EN() ? '.' : ',') + ' GB';
  const when = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleDateString(EN() ? 'en' : 'es-ES', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString(EN() ? 'en' : 'es-ES', { hour: '2-digit', minute: '2-digit' }); };
  function label() { if (!cfg.on) return L('Guardar en Google Drive…', 'Save to Google Drive…'); return st.state === 'sync' ? L('Google Drive: sincronizando…', 'Google Drive: syncing…') : st.state === 'login' ? L('Google Drive: toca para conectar', 'Google Drive: tap to connect') : st.state === 'error' ? L('Google Drive: hay un aviso', 'Google Drive: check a notice') : st.state === 'offline' ? L('Google Drive: sin conexión', 'Google Drive: offline') : 'Google Drive'; }
  const hint = () => cfg.on ? (st.last ? L('Al día a las ', 'Up to date at ') + new Date(st.last).toTimeString().slice(0, 5) : cfg.email || '') : L('Empieza en el móvil y sigue en el ordenador', 'Start on your phone, continue on your computer');

  function sheet() {
    css(); const ov = el('div', 'shn-ov'), box = el('div', 'shn'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Google Drive'); ov.appendChild(box); document.body.appendChild(ov);
    const close = () => { ov.remove(); subs.delete(paint); document.removeEventListener('keydown', esc); }, esc = e => { if (e.key === 'Escape') close(); }; document.addEventListener('keydown', esc); ov.addEventListener('click', e => { if (e.target === ov) close(); });
    let was = '', ver = 0; const stBox = el('div', 'shn-st'); stBox.setAttribute('role', 'status');
    function paint() { const s = st.state; stBox.className = 'shn-st' + (s === 'error' ? ' err' : ''); stBox.textContent = s === 'sync' ? (st.msg || L('Sincronizando…', 'Syncing…')) + (st.of > 1 ? ' (' + Math.min(st.n + 1, st.of) + L(' de ', ' of ') + st.of + ')' : '') : s === 'login' ? L('Google pide que vuelvas a entrar. Lo que hagas mientras tanto se queda guardado aquí y se subirá después.', 'Google needs you to sign in again. Your work stays saved here and will upload later.') : s === 'offline' ? L('Sin conexión. Se subirá cuando vuelva.', 'Offline. It will upload when you are back.') : s === 'error' ? L('No se ha podido subir todo:\n', 'Not everything uploaded:\n') + st.err : st.last ? L('Todo al día · ', 'Up to date · ') + when(st.last) : L('Conectado', 'Connected'); if (was !== s) { was = s; draw(); } }
    async function draw() {
      const v = ++ver, keep = box.scrollTop, app = me, f = document.createDocumentFragment(); await loadCfg();
      f.appendChild(el('h3', null, 'Google Drive'));
      if (!can()) { f.appendChild(el('p', null, why())); }
      else if (!cfg.on) {
        f.appendChild(el('p', null, L('Tus proyectos se guardan en este dispositivo y también en tu Drive. Así empiezas una canción en el móvil y la sigues en el ordenador. Sirve la misma cuenta para todas las apps de Sampled Head.', 'Your projects are saved on this device and in your Drive, so you can start a song on your phone and continue on your computer. One account for all Sampled Head apps.')));
        f.appendChild(el('p', null, L('Las apps solo pueden ver los archivos que crean ellas, no el resto de tu Drive.', 'The apps can only see the files they create, not the rest of your Drive.')));
        f.appendChild(btn(L('Conectar con Google Drive', 'Connect Google Drive'), async () => { if (await connect()) { emit(); draw(); if (me) sync({ full: true }); else emit({ state: 'idle' }); } }, 'pri'));
        const a = el('a', null, L('Privacidad', 'Privacy')); a.href = SITE + '/SH-apps/privacidad.html'; a.target = '_blank'; a.rel = 'noopener'; a.style.cssText = 'color:inherit;margin-left:14px;font-size:13px'; f.appendChild(a);
      } else {
        const q = cfg.quota; f.appendChild(el('p', null, (cfg.email || '') + (q && q.limit ? ' · ' + gb(+q.usage) + L(' de ', ' of ') + gb(+q.limit) : ''))); if (app) f.appendChild(stBox);
        const top = el('div', 'shn-f'); top.style.justifyContent = 'flex-start';
        if (app) top.appendChild(st.state === 'login' ? btn(L('Conectar', 'Connect'), async () => { if (await connect()) await sync({}); }, 'pri') : btn(L('Sincronizar ahora', 'Sync now'), () => sync({ full: true }), 'pri')); f.appendChild(top);
        if (app) await rows(f, app); else await summary(f);
        f.appendChild(el('h4', null, L('Dónde guardar', 'Where to save')));
        const opt = (m, t, s) => { const l = el('label'), i = el('input'); i.type = 'radio'; i.name = 'shn-m'; i.checked = cfg.mode === m; i.onchange = async () => { await saveCfg({ mode: m }); if (me) sync({}); }; const d = el('span', null, t); d.appendChild(el('small', null, s)); l.appendChild(i); l.appendChild(d); f.appendChild(l); };
        opt('both', L('En este dispositivo y en Drive', 'On this device and in Drive'), L('Lo tienes todo siempre a mano, también sin conexión.', 'Always at hand, even offline.'));
        opt('cloud', L('Sobre todo en Drive', 'Mostly in Drive'), L('Lo que no abras en 7 días se quita de aquí para ahorrar espacio y queda en Drive.', 'What you do not open for 7 days is removed from here to save space and stays in Drive.'));
        const l = el('label'), i = el('input'); i.type = 'checkbox'; i.checked = !!cfg.exp; i.onchange = () => saveCfg({ exp: i.checked }); const d = el('span', null, L('Subir también lo que exporte', 'Also upload what I export')); d.appendChild(el('small', null, L('WAV, proyectos de Live, Move, MPC… van a «Exportaciones».', 'WAV, Live, Move and MPC projects go to “Exports”.'))); l.appendChild(i); l.appendChild(d); f.appendChild(l);
        const g = el('div', 'shn-f'); g.appendChild(btn(L('Abrir en Drive', 'Open in Drive'), async () => { const id = await act(root); const u = 'https://drive.google.com/drive/folders/' + id; if (G.SHSuite && G.SHSuite.openUrl) G.SHSuite.openUrl(u); else G.open(u, '_blank', 'noopener'); })); g.appendChild(btn(L('Desconectar', 'Disconnect'), async () => { if (confirm(L('¿Dejar de usar Google Drive en todas las apps de este dispositivo? No se borra nada, ni aquí ni en Drive.', 'Stop using Google Drive in all apps on this device? Nothing is deleted.'))) { await disconnect(); draw(); } })); f.appendChild(g);
      }
      const c = el('div', 'shn-f'), x = el('button', null, L('Cerrar', 'Close')); x.type = 'button'; x.onclick = close; c.appendChild(x); f.appendChild(c);
      if (v !== ver) return; box.replaceChildren(f); box.scrollTop = keep;
    }
    async function rows(f, app) {
      const S = (await sall('st')).filter(x => x.app === app && x.fid || (x.app === app && x.local)), seen = new Map(S.map(x => [x.id, x])), L1 = [];
      for (const col of SPEC[app].cols) for (const k of await keysOf(col)) { const id = await kid(app, col.c, k); if (!seen.has(id)) L1.push({ id, col: col.c, key: k, title: null, fresh: true }); }
      for (const x of L1) { const col = colOf(app, x.col), v = await readLocal(col, x.key); x.title = v ? col.title(x.key, v.main) : String(x.key); x.kind = kindOf(col, x.key); }
      const A = [...S, ...L1].sort((a, b) => String(a.title).localeCompare(String(b.title), 'es', { numeric: true })); if (!SPEC[app].cols.length) { f.appendChild(el('p', null, SPEC[app].ls.length ? L('De esta app se sincronizan tus presets y listas.', 'This app syncs your presets and lists.') : L('Esta app no guarda proyectos. Con Drive se suben sus exportaciones.', 'This app has no projects. Its exports go to Drive.'))); return; }
      if (!A.length) { f.appendChild(el('p', null, L('Todavía no hay proyectos guardados. Al guardar uno, se sube solo.', 'No saved projects yet. They upload by themselves when you save.'))); return; }
      f.appendChild(el('h4', null, L('Tus proyectos', 'Your projects')));
      for (const x of A) {
        const r = el('div', 'shn-r'), d = el('div'), col = colOf(app, x.col); if (!col) continue; d.appendChild(el('b', null, x.title || '')); const only = x.gone ? L('Solo en Drive', 'Only in Drive') : x.local || x.det ? L('Solo en este dispositivo', 'Only on this device') : x.newer ? L('Hay una versión más nueva en Drive', 'Newer version in Drive') : x.fresh || x.dirty ? L('Pendiente de subir', 'Waiting to upload') : L('Aquí y en Drive', 'Here and in Drive');
        d.appendChild(el('small', null, (x.err ? '⚠ ' + x.err + ' · ' : '') + [x.kind, only, x.mt && when(x.mt) + (x.from ? ' (' + x.from + ')' : '')].filter(Boolean).join(' · '))); r.appendChild(d);
        const add = (t, g, c) => r.appendChild(btn(t, async () => { await g(); await draw(); }, c));
        if (x.gone) { add(L('Traer', 'Get'), () => act(async () => { const R = (await list(prop('sh', 'item') + ' and ' + prop('app', app) + ' and ' + prop('kh', x.id.split('|')[2])))[0]; if (!R) { await sdel('st', x.id); throw new Error(L('Ya no está en Drive', 'It is no longer in Drive')); } await step(app, col, undefined, R, x, x.id, { force: true, got: 0, sent: 0, copies: [] }); await patch(x.id, { used: Date.now() }); emit({ msg: '' }); }), 'pri'); add(L('Borrar', 'Delete'), async () => { if (confirm(L('¿Borrar «', 'Delete «') + x.title + L('» de Drive? Irá a su papelera.', '» from Drive? It goes to its trash.'))) await act(async () => { await trash(x.fid); await sdel('st', x.id); }); }); }
        else if (x.newer) add(L('Traer la nueva', 'Get the new one'), async () => { touched.delete(x.id); await patch(x.id, { newer: undefined }); await sync({ quiet: true }); }, 'pri');
        else if (x.local || x.det) add(L('Subir', 'Upload'), async () => { await patch(x.id, { app, col: x.col, key: x.key, local: undefined, det: undefined, fid: undefined, hash: undefined, dirty: 1 }); await sync({}); }, 'pri');
        else { if (x.fid && !x.dirty) add(L('Dejar solo en Drive', 'Keep only in Drive'), async () => { if (!confirm(L('¿Quitar «', 'Remove «') + x.title + L('» de este dispositivo? Queda en Drive y puedes traerlo cuando quieras.', '» from this device? It stays in Drive.'))) return; await act(async () => { const cur = await readLocal(col, x.key), P = cur && await pack(app, col, x.key, cur), R = await (await call('/drive/v3/files/' + x.fid + '?fields=' + encodeURIComponent('trashed,' + F))).json(); if (!cur || R.trashed || R.appProperties.hash !== P.hash) throw new Error(L('Sincroniza antes: la copia de Drive no es igual que la de aquí.', 'Sync first: the Drive copy is different.')); await dropLocal(col, x.key); await patch(x.id, { gone: 'space' }); }); }); if (!x.fid) add(L('No subir', 'Do not upload'), () => patch(x.id, { app, col: x.col, key: x.key, title: x.title, kind: x.kind, local: 1, dirty: undefined })); }
        f.appendChild(r);
      }
    }
    async function summary(f) { try { const its = await act(() => list('(' + prop('sh', 'item') + ' or ' + prop('sh', 'exp') + ')'), true), n = {}; its.forEach(x => { const a = x.appProperties.app, o = n[a] || (n[a] = { i: 0, e: 0 }); if (x.appProperties.sh === 'item') o.i++; else o.e++; }); f.appendChild(el('h4', null, L('En tu Drive', 'In your Drive'))); if (!its.length) f.appendChild(el('p', null, L('Todavía no hay nada. Abre cualquier app y guarda un proyecto.', 'Nothing yet. Open any app and save a project.'))); for (const a in SPEC) if (n[a]) { const r = el('div', 'shn-r'), d = el('div'); d.appendChild(el('b', null, SPEC[a].name)); d.appendChild(el('small', null, [n[a].i && n[a].i + (n[a].i === 1 ? L(' proyecto', ' project') : L(' proyectos', ' projects')), n[a].e && n[a].e + (n[a].e === 1 ? L(' exportación', ' export') : L(' exportaciones', ' exports'))].filter(Boolean).join(' · '))); r.appendChild(d); f.appendChild(r); } } catch (e) { f.appendChild(el('p', null, e.code === 'login' ? L('Google pide que vuelvas a entrar.', 'Google needs you to sign in again.') : e.message)); f.appendChild(btn(L('Conectar', 'Connect'), async () => { if (await connect()) draw(); }, 'pri')); } }
    subs.add(paint); was = st.state; paint(); draw(); return { close };
  }

  /* ---------------- arranque: lo llama el menú común (sh-core) o cada app que no lo lleva ---------------- */
  async function start(app) {
    if (me || !SPEC[app]) return; me = app; await loadCfg(); if (!cfg.on || !can()) return emit(); try { st.last = (await sget('meta', 'last|' + app)) || 0; } catch (e) {} emit({ state: 'idle' });
    setTimeout(() => sync({ full: Date.now() - st.last > 7 * 864e5 }), TEST ? 300 : 4000); let seen = Date.now();
    addEventListener('online', () => sync({ quiet: true }));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (tm) { clearTimeout(tm); tm = 0; t0 = 0; sync({ quiet: true }); } } else if (Date.now() - seen > 120000) { seen = Date.now(); sync({}); } });
  }
  G.SH = Object.assign(G.SH || {}, { cloud: { version: VERSION, start, sync, sheet, connect, disconnect, label, hint, can, keepExport, get state() { return st; }, get cfg() { return cfg; }, on: f => { subs.add(f); return () => subs.delete(f); }, _t: { merge3, sall, sget, touched, SPEC, pack, readLocal, kid } } });
})(typeof window !== 'undefined' ? window : self);

/* sh-move.js — sets de Ableton Move (.ablbundle), común para todas las apps de Sampled Head (24-12-2026).
 * Reglas y medidas sacadas del sistema 2.1.6 del Move en marcha (MoveLab) y de su Move Manager, probando un cambio cada vez:
 *  · rechaza: dos notas iguales que se pisen (compara en 32 bits), fuerza fuera de 1–127, duración 0, nota fuera de 0–127,
 *    rootNote fuera de 0–11, color de clip o pista fuera de 0–25 y más de un clip sonando (isPlaying) en la misma pista
 *  · NO avisa, pero sale mal: muestra que falta, más de 4 pistas u 8 escenas, panorama en ±1 (va en ±50), volumen por las nubes
 *  · panorama de pista ±50; el de una celda, ±1 (medido: 1 = un solo lado)
 *  · fuerza → volumen de una celda: 0,4 dB × Voice_VelocityToVolume por unidad, con el cero en la fuerza 70
 * SH.move.check(set, nombres) arregla lo que se puede sin cambiar la música y avisa del resto. SH.move.build(spec) hace un set entero. */
(function (G) {
  'use strict';
  const SH = G.SH = G.SH || {}, MV = SH.move = {};
  const TPL = {"cell":{"name":"","color":0,"devices":[{"presetUri":null,"kind":"drumCell","name":"","parameters":{"Effect_EightBitFilterDecay":5.0,"Effect_EightBitResamplingRate":14080.0,"Effect_FmAmount":0.0,"Effect_FmFrequency":1000.0,"Effect_LoopLength":0.3,"Effect_LoopOffset":0.02,"Effect_NoiseAmount":0.0,"Effect_NoiseFrequency":10000.0,"Effect_On":true,"Effect_PitchEnvelopeAmount":0.0,"Effect_PitchEnvelopeDecay":0.3,"Effect_PunchAmount":0.0,"Effect_PunchTime":0.12016,"Effect_RingModAmount":0.0,"Effect_RingModFrequency":1000.0,"Effect_StretchFactor":1.0,"Effect_StretchGrainSize":0.1,"Effect_SubOscAmount":0.0,"Effect_SubOscFrequency":60.0,"Effect_Type":"Stretch","Enabled":true,"NotePitchBend":true,"Pan":0.0,"Voice_Detune":0.0,"Voice_Envelope_Attack":0.001,"Voice_Envelope_Decay":0.05,"Voice_Envelope_Hold":60.0,"Voice_Envelope_Mode":"A-H-D","Voice_Filter_Frequency":22000.0,"Voice_Filter_On":true,"Voice_Filter_PeakGain":1.0,"Voice_Filter_Resonance":0.0,"Voice_Filter_Type":"Lowpass","Voice_Gain":1.0,"Voice_ModulationAmount":0.0,"Voice_ModulationSource":"Velocity","Voice_ModulationTarget":"Filter","Voice_PitchToEnvelopeModulation":true,"Voice_PlaybackLength":1.0,"Voice_PlaybackStart":0.0,"Voice_Transpose":0,"Voice_VelocityToVolume":0.5,"Volume":-12.0},"deviceData":{"sampleUri":null}}],"mixer":{"pan":0.0,"solo-cue":false,"speakerOn":true,"volume":0.0,"sends":[{"isEnabled":true,"amount":-70.0}]},"drumZoneSettings":{"receivingNote":36,"sendingNote":60,"chokeGroup":null}},"ret":[{"name":"","color":0,"devices":[{"presetUri":null,"kind":"reverb","name":"","parameters":{"AllPassGain":0.6,"AllPassSize":0.4,"BandFreq":829.9998,"BandHighOn":false,"BandLowOn":true,"BandWidth":5.85,"ChorusOn":true,"CutOn":true,"DecayTime":1200.0,"DiffuseDelay":0.5,"EarlyReflectModDepth":17.5,"EarlyReflectModFreq":0.2977,"Enabled":true,"FlatOn":true,"FreezeOn":false,"HighFilterType":"Shelf","MixDiffuse":1.0,"MixDirect":1.0,"MixReflect":1.0,"PreDelay":2.5,"RoomSize":99.99999,"RoomType":"SuperEco","ShelfHiFreq":4500.001,"ShelfHiGain":0.7,"ShelfHighOn":true,"ShelfLoFreq":90.0,"ShelfLoGain":1.0,"ShelfLowOn":true,"SizeModDepth":0.02,"SizeModFreq":0.02,"SizeSmoothing":"Fast","SpinOn":true,"StereoSeparation":100.0},"deviceData":{}}],"mixer":{"pan":0.0,"solo-cue":false,"speakerOn":true,"volume":0.0,"sends":[{"isEnabled":false,"amount":-70.0}]}}],"fx":{"presetUri":null,"kind":"saturator","name":"Saturator","parameters":{"BaseDrive":0.0,"BassShaperThreshold":-50.0,"ColorDepth":0.0,"ColorFrequency":1000.0,"ColorOn":true,"ColorWidth":0.3,"DryWet":0.0,"Enabled":true,"Oversampling":false,"PostClip":"off","PostDrive":0.0,"PreDcFilter":false,"PreDrive":0.0,"Type":"Analog Clip","WsCurve":0.7890625,"WsDamp":0.0,"WsDepth":0.0234375,"WsDrive":1.0,"WsLin":0.171875,"WsPeriod":0.1328125},"deviceData":{}},"master":{"color":3,"isSelected":false,"devices":[{"presetUri":"ableton:/packs/abl-core-library/Audio%20Effects/Dynamics/Punch%20Glue.json","kind":"audioEffectRack","name":"Punch Glue","lockId":1001,"lockSeal":-100211998,"parameters":{"Enabled":true,"Macro0":63.3528,"Macro1":63.5,"Macro2":63.3528,"Macro3":{"value":32.89003,"customName":"Comp Hi Pass"},"Macro4":{"value":29.73539,"customName":"Release"},"Macro5":{"value":101.8898,"presetValue":44.97289,"customName":"Threshold"},"Macro6":{"value":0.0,"presetValue":10.58333},"Macro7":{"value":127.0,"customName":"Comp Dry/Wet"}},"chains":[{"name":"","color":0,"devices":[{"presetUri":null,"kind":"channelEq","name":"","parameters":{"Enabled":true,"Gain":1.0,"HighShelfGain":{"value":0.9999999,"macroMapping":{"macroIndex":2,"rangeMin":0.18,"rangeMax":5.6}},"HighpassOn":false,"LowShelfGain":{"value":0.9999999,"macroMapping":{"macroIndex":0,"rangeMin":0.18,"rangeMax":5.6}},"MidFrequency":579.9999,"MidGain":{"value":1.0,"macroMapping":{"macroIndex":1,"rangeMin":0.25,"rangeMax":4.0}}},"deviceData":{}},{"presetUri":null,"kind":"compressor","name":"","parameters":{"Attack":1.0,"AutoReleaseControlOnOff":false,"DryWet":{"value":1.0,"macroMapping":{"macroIndex":7,"rangeMin":0.0,"rangeMax":1.0}},"Enabled":{"value":true,"macroMapping":{"macroIndex":7,"rangeMin":1.0,"rangeMax":127.0}},"ExpansionRatio":1.15,"Gain":{"value":0.0,"macroMapping":{"macroIndex":6,"rangeMin":0.0,"rangeMax":36.0}},"GainCompensation":false,"Knee":0.1,"LogEnvelope":true,"Model":"RMS","Ratio":2.0,"Release":{"value":30.0,"macroMapping":{"macroIndex":4,"rangeMin":1.0,"rangeMax":1000.0}},"SideChainEq_Freq":{"value":80.0,"macroMapping":{"macroIndex":3,"rangeMin":30.0,"rangeMax":15000.0}},"SideChainEq_Gain":0.0,"SideChainEq_Mode":"High pass","SideChainEq_On":true,"SideChainEq_Q":0.41,"Threshold":{"value":1.0,"macroMapping":{"macroIndex":5,"rangeMin":0.003162278,"rangeMax":1.0}}},"deviceData":{}}],"mixer":{"pan":0.0,"solo-cue":false,"speakerOn":true,"volume":0.0,"sends":[]}}]},{"presetUri":"ableton:/packs/abl-core-library/Audio%20Effects/Saturator/Analog%20Clip.json","kind":"saturator","name":"Analog Clip","parameters":{"BaseDrive":0.0,"BassShaperThreshold":-50.0,"ColorDepth":0.0,"ColorFrequency":1000.0,"ColorOn":true,"ColorWidth":0.3,"DryWet":{"value":0.0,"presetValue":1.0},"Enabled":true,"Oversampling":false,"PostClip":"off","PostDrive":-7.0,"PreDcFilter":false,"PreDrive":9.0,"Type":"Analog Clip","WsCurve":0.05,"WsDamp":0.0,"WsDepth":0.0,"WsDrive":1.0,"WsLin":0.5,"WsPeriod":0.0},"deviceData":{}},{"presetUri":null,"kind":"limiter","name":"","parameters":{"AutoRelease":false,"Ceiling":-0.3,"Enabled":true,"Gain":0.0,"LegacySmoothing":true,"LinkAmount":1.0,"LinkAmountMidSide":0.0,"Lookahead":"1.5 ms","Maximize":false,"MaximizeOutput":0.0,"MaximizeThreshold":0.0,"Mode":"Standard","Release":100.0,"Routing":"L/R"},"deviceData":{}}],"mixer":{"pan":0.0,"volume":0.0}},"meta":{"usedFeatures":["Compressor Device","Compressor Side Chain EQ","Drum Sampler Pitch > Env"]}};
  const FLT = new Set("AllPassGain,AllPassSize,Amount,Attack,BandFreq,BandWidth,BaseDrive,BassShaperThreshold,Ceiling,CenterFrequency,ColorDepth,ColorFrequency,ColorWidth,CyclingEnvelope_Hold,CyclingEnvelope_MidPoint,CyclingEnvelope_Rate,CyclingEnvelope_Ratio,CyclingEnvelope_Time,DecayTime,DelayLine_OffsetL,DelayLine_OffsetR,DelayLine_PingPongDelayTimeL,DelayLine_PingPongDelayTimeR,DelayLine_SimpleDelayTimeL,DelayLine_SimpleDelayTimeR,DelayLine_TimeL,DelayLine_TimeR,DiffuseDelay,DoublerDelayTime,DryWet,EarlyReflectModDepth,EarlyReflectModFreq,Effect_EightBitFilterDecay,Effect_EightBitResamplingRate,Effect_FmAmount,Effect_FmFrequency,Effect_LoopLength,Effect_LoopOffset,Effect_NoiseAmount,Effect_NoiseFrequency,Effect_PitchEnvelopeAmount,Effect_PitchEnvelopeDecay,Effect_PunchAmount,Effect_PunchTime,Effect_RingModAmount,Effect_RingModFrequency,Effect_StretchFactor,Effect_StretchGrainSize,Effect_SubOscAmount,Effect_SubOscFrequency,Envelope1_Attack,Envelope1_Decay,Envelope1_Release,Envelope1_Sustain,Envelope2_Attack,Envelope2_Decay,Envelope2_Release,Envelope2_Sustain,Envelope_Amount,Envelope_Attack,Envelope_Release,ExpansionRatio,Feedback,Filter_Bandwidth,Filter_DjControl,Filter_Drive,Filter_Frequency,Filter_HiPassFrequency,Filter_ModAmount1,Filter_ModAmount2,Filter_Morph,Filter_Resonance,Filter_Tracking,Filter_VowelFormant,FlangerDelayTime,Gain,Global_DriftDepth,Global_Glide,Global_MonoVoiceDepth,Global_PolyVoiceDepth,Global_StereoVoiceDepth,Global_UnisonVoiceDepth,Global_VolVelMod,Global_Volume,HighShelfGain,HighpassFrequency,InternalSideChainGain,Jitter,Knee,Lfo_Amount,Lfo_Frequency,Lfo_ModAmount,Lfo_Morph,Lfo_Phase,Lfo_PhaseOffset,Lfo_Rate,Lfo_Ratio,Lfo_Smoothing,Lfo_Spin,Lfo_Time,LinkAmount,LinkAmountMidSide,LowShelfGain,Macro0,Macro1,Macro2,Macro3,Macro4,Macro5,Macro6,Macro7,MaximizeOutput,MaximizeThreshold,MidFrequency,MidGain,MixDiffuse,MixDirect,MixReflect,Mixer_NoiseLevel,Mixer_OscillatorGain1,Mixer_OscillatorGain2,ModulationBlend,ModulationMatrix_Amount1,ModulationMatrix_Amount2,ModulationMatrix_Amount3,Modulation_Amount,Modulation_AmountFilter,Modulation_AmountTime,Modulation_DutyCycle,Modulation_EnvelopeAmount,Modulation_EnvelopeAttack,Modulation_EnvelopeRelease,Modulation_Frequency,Modulation_Frequency2,Modulation_LfoBlend,Modulation_PhaseOffset,Modulation_Spin,Oscillator1_Shape,Oscillator1_ShapeMod,Oscillator2_Detune,Output,OutputGain,Pan,PitchModulation_Amount1,PitchModulation_Amount2,PostDrive,PostFilterValue,PreDelay,PreDrive,QuantizerShape,Rate,Ratio,Release,RoomSize,SafeBassFrequency,SampleRate,Shaping,ShelfHiFreq,ShelfHiGain,ShelfLoFreq,ShelfLoGain,SideChainEq_Freq,SideChainEq_Gain,SideChainEq_Q,SizeModDepth,SizeModFreq,Spread,StereoSeparation,VibratoOffset,Voice_AmplitudeEnvelope_Attack,Voice_AmplitudeEnvelope_Decay,Voice_AmplitudeEnvelope_Release,Voice_AmplitudeEnvelope_Sustain,Voice_Detune,Voice_Envelope_Attack,Voice_Envelope_Decay,Voice_Envelope_Hold,Voice_Filter1_Drive,Voice_Filter1_Frequency,Voice_Filter1_Morph,Voice_Filter1_Resonance,Voice_Filter2_Drive,Voice_Filter2_Frequency,Voice_Filter2_Morph,Voice_Filter2_Resonance,Voice_FilterEnvelope_Attack,Voice_FilterEnvelope_Decay,Voice_FilterEnvelope_Release,Voice_FilterEnvelope_Sustain,Voice_Filter_Frequency,Voice_Filter_FrequencyModulationAmounts_LfoAmount,Voice_Filter_PeakGain,Voice_Filter_Resonance,Voice_Gain,Voice_Global_Glide,Voice_Lfo_Rate,Voice_ModulationAmount,Voice_Modulators_Amount,Voice_Modulators_AmpEnvelope_Slopes_Attack,Voice_Modulators_AmpEnvelope_Slopes_Decay,Voice_Modulators_AmpEnvelope_Slopes_Release,Voice_Modulators_AmpEnvelope_Sustain,Voice_Modulators_AmpEnvelope_Times_Attack,Voice_Modulators_AmpEnvelope_Times_Decay,Voice_Modulators_AmpEnvelope_Times_Release,Voice_Modulators_Envelope2_Slopes_Attack,Voice_Modulators_Envelope2_Slopes_Decay,Voice_Modulators_Envelope2_Slopes_Release,Voice_Modulators_Envelope2_Times_Attack,Voice_Modulators_Envelope2_Times_Decay,Voice_Modulators_Envelope2_Times_Release,Voice_Modulators_Envelope2_Values_Final,Voice_Modulators_Envelope2_Values_Initial,Voice_Modulators_Envelope2_Values_Peak,Voice_Modulators_Envelope2_Values_Sustain,Voice_Modulators_Envelope3_Slopes_Attack,Voice_Modulators_Envelope3_Slopes_Decay,Voice_Modulators_Envelope3_Slopes_Release,Voice_Modulators_Envelope3_Times_Attack,Voice_Modulators_Envelope3_Times_Decay,Voice_Modulators_Envelope3_Times_Release,Voice_Modulators_Envelope3_Values_Final,Voice_Modulators_Envelope3_Values_Initial,Voice_Modulators_Envelope3_Values_Peak,Voice_Modulators_Envelope3_Values_Sustain,Voice_Modulators_Lfo1_Shape_Amount,Voice_Modulators_Lfo1_Shape_PhaseOffset,Voice_Modulators_Lfo1_Shape_Shaping,Voice_Modulators_Lfo1_Time_AttackTime,Voice_Modulators_Lfo1_Time_Rate,Voice_Modulators_Lfo2_Shape_Amount,Voice_Modulators_Lfo2_Shape_PhaseOffset,Voice_Modulators_Lfo2_Shape_Shaping,Voice_Modulators_Lfo2_Time_AttackTime,Voice_Modulators_Lfo2_Time_Rate,Voice_Modulators_TimeScale,Voice_Oscillator1_Effects_Effect1,Voice_Oscillator1_Effects_Effect2,Voice_Oscillator1_Gain,Voice_Oscillator1_Pan,Voice_Oscillator1_Pitch_Detune,Voice_Oscillator1_Wavetables_WavePosition,Voice_Oscillator2_Effects_Effect1,Voice_Oscillator2_Effects_Effect2,Voice_Oscillator2_Gain,Voice_Oscillator2_Pan,Voice_Oscillator2_Pitch_Detune,Voice_Oscillator2_Wavetables_WavePosition,Voice_PlaybackLength,Voice_PlaybackStart,Voice_SubOscillator_Gain,Voice_SubOscillator_Tone,Voice_Unison_Amount,Voice_VelocityToVolume,Volume,Warmth,Width,WsCurve,WsDamp,WsDepth,WsDrive,WsLin,WsPeriod,amount,duration,end,globalGrooveAmount,offVelocity,pan,rangeMax,rangeMin,start,startTime,stepEditorScrollPosition,tempo,time,velocity,volume".split(',')), INT = new Set("BitDepth,CyclingEnvelope_SyncedRate,Envelope_SahRate,Filter_VowelPitch,Global_PitchBendRange,Global_SerialNumber,Global_Transpose,Lfo_SahRate,Lfo_Sixteenth,Lfo_Steps,Lfo_SyncedRate,Modulation_SyncedRate2,Notches,Oscillator1_Transpose,Oscillator2_Transpose,Voice_Filter_FrequencyModulationAmounts_EnvelopeAmount,Voice_Global_Transpose,Voice_Modulators_Lfo1_Time_SyncedRate,Voice_Modulators_Lfo2_Time_SyncedRate,Voice_Oscillator1_Pitch_Transpose,Voice_Oscillator2_Pitch_Transpose,Voice_Transpose,Voice_Unison_VoiceCount,chokeGroup,color,grooveId,id,lockId,lockSeal,macroIndex,noteNumber,parameterId,receivingNote,sendingNote,rootNote,uiOctaveIndex".split(','));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), copy = o => JSON.parse(JSON.stringify(o)), r2 = x => Math.round(x * 100) / 100, r6 = x => Math.round(x * 1e6) / 1e6;
  const f32 = Math.fround || (x => new Float32Array([x])[0]);
  MV.COLS = [11, 15, 7, 16]; MV.TRACKS = 4; MV.SCENES = 8; MV.CELLS = 16; MV.MAXMB = 800;
  /* JSON con los tipos de Ableton: los decimales siempre con punto */
  MV.json = function (o, ind, pk, pp) {
    ind = ind || 0; const sp = '  '.repeat(ind), sp2 = '  '.repeat(ind + 1);
    if (o === null || o === undefined) return 'null';
    if (typeof o === 'number') { const fl = FLT.has(pk) || ((pk === 'value' || pk === 'presetValue') && !INT.has(pp)); if (!isFinite(o)) return '0.0'; const t = String(o); return fl && /^-?\d+$/.test(t) ? t + '.0' : t; }
    if (typeof o === 'string' || typeof o === 'boolean') return JSON.stringify(o);
    if (Array.isArray(o)) return o.length ? '[\n' + o.map(v => sp2 + MV.json(v, ind + 1, pk, pp)).join(',\n') + '\n' + sp + ']' : '[]';
    const ks = Object.keys(o); return ks.length ? '{\n' + ks.map(k => sp2 + JSON.stringify(k) + ': ' + MV.json(o[k], ind + 1, k, pk)).join(',\n') + '\n' + sp + '}' : '{}';
  };
  const vol = (a, v) => a * 0.4 * (v - 70);          // dB que añade la fuerza v con Voice_VelocityToVolume = a
  MV.velDb = vol;

  /* notas de un clip: dentro de los límites, sin duplicados y sin que se pisen las del mismo tono. Devuelve {notes, n} (n = cuántas ha tocado) */
  MV.cleanNotes = function (list, len) {
    let n = 0; const by = new Map(), out = [];
    for (const q of list || []) {
      const num = Math.round(q.noteNumber); if (!(num >= 0 && num <= 127) || !isFinite(q.startTime) || (len > 0 && q.startTime >= len - 1e-6)) { n++; continue; }
      const m = Object.assign({}, q, { noteNumber: num, startTime: Math.max(0, r6(q.startTime)), duration: r6(isFinite(q.duration) ? q.duration : 0.25), velocity: clamp(isFinite(q.velocity) ? q.velocity : 100, 1, 127), offVelocity: clamp(q.offVelocity || 0, 0, 127) });
      if (m.duration < 0.01) m.duration = 0.01; if (m.velocity !== q.velocity || m.startTime < q.startTime - 1e-5 || m.startTime > q.startTime + 1e-5 || Math.abs(m.duration - q.duration) > 1e-5) n++;
      if (!by.has(num)) by.set(num, []); by.get(num).push(m);
    }
    for (const l of by.values()) {
      l.sort((a, b) => a.startTime - b.startTime || b.velocity - a.velocity); let last = null;
      for (const m of l) {
        if (last && m.startTime - last.startTime < 0.005) { n++; if (m.duration > last.duration) last.duration = m.duration; continue; }
        if (last && f32(f32(last.startTime) + f32(last.duration)) > f32(m.startTime) - 0.0004) { const d = r6(m.startTime - last.startTime - 0.0005); if (d < last.duration - 0.001) n++; last.duration = Math.max(0.004, d); }
        out.push(m); last = m;
      }
    }
    return { notes: out.sort((a, b) => a.startTime - b.startTime || a.noteNumber - b.noteNumber), n };
  };

  /* repasa un set ya montado. names: rutas de las muestras que van en el paquete («Samples/…»). Cambia el set y devuelve lo que ha arreglado y lo que hay que saber */
  MV.check = function (set, names) {
    const fixed = [], warn = [], T = set.tracks || (set.tracks = []); let notes = 0, cols = 0, play = 0, pans = 0;
    if (T.length > MV.TRACKS) { warn.push('El Move tiene 4 pistas: sobran ' + (T.length - 4)); T.length = 4; }
    const col = c => { const v = c == null || !isFinite(c) ? 0 : Math.round(c); if (v < 0 || v > 25) { cols++; return ((v % 26) + 26) % 26; } return v; };
    T.forEach((t, i) => {
      t.color = col(t.color); const S = t.clipSlots || (t.clipSlots = []); let on = -1, max = 0;
      if (S.slice(MV.SCENES).some(s => s && s.clip)) warn.push('Pista ' + (i + 1) + ': solo caben 8 clips; los demás no van'); S.length = Math.min(S.length, MV.SCENES); while (S.length < MV.SCENES) S.push({ hasStop: true, clip: null });
      S.forEach((s, k) => {
        const c = s && s.clip; if (!c) return; c.color = col(c.color); const len = c.region && c.region.end;
        if (c.notes) { const q = MV.cleanNotes(c.notes, len); notes += q.n; c.notes = q.notes; }
        if (c.isPlaying) { if (on >= 0) { c.isPlaying = false; play++; } else on = k; } else c.isPlaying = false; max++;
      });
      const m = t.mixer; if (m) { const ob = v => v && typeof v === 'object' && 'value' in v, fix = (k, lo, hi) => { const v = ob(m[k]) ? m[k].value : m[k], w = clamp(isFinite(v) ? v : 0, lo, hi); if (ob(m[k])) m[k].value = w; else m[k] = w; return w !== v; }; if (fix('pan', -50, 50)) pans++; fix('volume', -70, 6); }   // {value, id}: mando con movimiento grabado (26.12.105)
    });
    while ((set.scenes || (set.scenes = [])).length < MV.SCENES) set.scenes.push({ name: '', color: null }); set.scenes.length = MV.SCENES;
    if (!(set.tempo >= 20 && set.tempo <= 999)) { warn.push('Tempo fuera de lo que admite Ableton (20–999): se deja en ' + clamp(set.tempo || 120, 20, 999)); set.tempo = clamp(set.tempo || 120, 20, 999); }
    if (!(set.rootNote >= 0 && set.rootNote <= 11)) { set.rootNote = ((Math.round(set.rootNote || 0) % 12) + 12) % 12; fixed.push('tono fuera de rango'); }
    if (names) {
      const have = new Set(names.map(n => { try { return decodeURIComponent(n); } catch (e) { return n; } })), miss = new Set();
      (function w(o) { if (Array.isArray(o)) return o.forEach(w); if (o && typeof o === 'object') for (const k in o) { if (k === 'sampleUri' && typeof o[k] === 'string' && o[k].indexOf('Samples/') === 0) { let u = o[k]; try { u = decodeURIComponent(u); } catch (e) { } if (!have.has(u)) miss.add(u.slice(8)); } else w(o[k]); } })(set.tracks);
      if (miss.size) warn.push('Faltan ' + miss.size + ' muestras (' + [...miss].slice(0, 3).join(', ') + '): esos pads saldrán mudos');
    }
    if (notes) fixed.push(notes + (notes === 1 ? ' nota' : ' notas') + ' que el Move rechaza'); if (cols) fixed.push(cols + ' colores'); if (play) fixed.push(play + ' clips que sonaban a la vez en su pista'); if (pans) fixed.push('panorama');
    return { fixed, warn };
  };

  /* ---- hacer un set ----
   * spec = { name, folder, tempo, root 0–11, scale 'Minor'…, scenes: [nombres], tracks: [hasta 4] }
   * pista = { name, vol dB, pan −50…50, mute, solo, clips: { hueco: { name, len (negras), notes: [{noteNumber, startTime, duration, velocity}], on } }, y una de estas dos:
   *   cells: [hasta 16: { file, data, name, vol, pan, semi, cents, choke, gate, release, attack, hold, decay, start, length, vel (0–1), dark (0–1: los golpes flojos, más oscuros), fx: {type, …Effect_*} }]  — nota 36 + celda
   *   sampler: { file, data, root (nota de la muestra), vol, vel, attack, release } } — una muestra en todo el teclado */
  MV.cell = function (c) {
    const e = copy(TPL.cell), p = e.devices[0].parameters, a = clamp(c.vel == null ? 0.26 : c.vel, 0, 1), st = Math.round((c.semi || 0) + (c.cents || 0) / 100), fine = (c.semi || 0) + (c.cents || 0) / 100 - st;
    e.devices[0].deviceData = { sampleUri: 'Samples/' + encodeURIComponent(c.file) };
    Object.assign(p, { Volume: r2(clamp((c.vol || 0) - vol(a, 127) + (c.gate ? 0 : 0.85), -36, 24))   /* medido: en A-H-D la celda suena 0,85 dB más baja que en A-S-R */, Voice_VelocityToVolume: Math.round(a * 1000) / 1000, Pan: Math.round(clamp((c.pan || 0) / 50, -1, 1) * 1000) / 1000, Voice_Transpose: clamp(st, -48, 48), Voice_Detune: Math.round(fine * 1e4) / 1e4, Voice_Gain: 1,
      Voice_Envelope_Attack: clamp(c.attack || 0.0001, 0.0001, 20), Voice_Envelope_Hold: clamp(c.hold || 60, 0.001, 60), Voice_Envelope_Mode: c.gate ? 'A-S-R' : 'A-H-D', Voice_Envelope_Decay: clamp(c.gate ? c.release || 0.03 : c.decay || 0.05, 0.001, 60), Voice_PlaybackStart: clamp(c.start || 0, 0, 1), Voice_PlaybackLength: clamp(c.length == null ? 1 : c.length, 0.001, 1) });
    if (c.dark > 0) { p.Voice_Filter_Type = 'Lowpass'; const D = clamp(c.dark, 0, 1); p.Voice_Filter_Frequency = r2(22000 * Math.pow(2, -D)); p.Voice_ModulationSource = 'Velocity'; p.Voice_ModulationTarget = 'Filter'; p.Voice_ModulationAmount = Math.round(0.3125 * D * 1e4) / 1e4; }   // medido: corte × 2^(4,8 · cantidad · (fuerza − 64) / 64)
    if (c.fx && c.fx.type) { p.Effect_On = true; p.Effect_Type = c.fx.type; for (const k in c.fx) if (k !== 'type') p['Effect_' + k] = c.fx[k]; }
    e.drumZoneSettings.chokeGroup = c.choke || null; return e;
  };
  MV.sampler = s => ({ presetUri: null, kind: 'melodicSampler', name: '', parameters: { Enabled: true, Voice_AmplitudeEnvelope_Attack: clamp(s.attack || 0.0001, 0.0001, 20), Voice_AmplitudeEnvelope_Decay: 60, Voice_AmplitudeEnvelope_Release: clamp(s.release || 0.05, 0.01, 30), Voice_AmplitudeEnvelope_Sustain: 1, Voice_AmplitudeEnvelope_SustainMode: 'Gate', Voice_Detune: Math.round(clamp((s.cents || 0) / 100, -0.5, 0.5) * 1e4) / 1e4, Voice_FilterEnvelope_Attack: 0.0001, Voice_FilterEnvelope_Decay: 1, Voice_FilterEnvelope_On: false, Voice_FilterEnvelope_Release: 0.05, Voice_FilterEnvelope_Sustain: 0, Voice_Filter_Frequency: 22000, Voice_Filter_FrequencyModulationAmounts_EnvelopeAmount: 0, Voice_Filter_FrequencyModulationAmounts_LfoAmount: 0, Voice_Filter_On: true, Voice_Filter_Resonance: 0, Voice_Filter_Slope: '24', Voice_Filter_Type: 'Lowpass', Voice_Gain: 1, Voice_Lfo_On: true, Voice_Lfo_Rate: 1, Voice_Lfo_Type: 'Sine', Voice_PlaybackLength: 1, Voice_PlaybackStart: 0, Voice_Transpose: clamp(60 - (s.root == null ? 60 : s.root), -48, 48), Voice_VelocityToVolume: s.vel == null ? 0.26 : s.vel, Volume: r2(clamp((s.vol || 0) - vol(s.vel == null ? 0.26 : s.vel, 127), -36, 24)) }, deviceData: { sampleUri: 'Samples/' + encodeURIComponent(s.file) } });
  const MAC = () => { const o = { Enabled: true }; for (let i = 0; i < 8; i++) o['Macro' + i] = 0; return o; };
  const strip = v => ({ pan: 0, 'solo-cue': false, speakerOn: true, volume: v || 0, sends: [] });
  MV.track = function (t, i) {
    t = t || {}; const nm = String(t.name || 'Pista ' + (i + 1)).slice(0, 32), dev = []; let inst;
    if (t.device) inst = t.device; else if (t.sampler) inst = MV.sampler(t.sampler);
    else inst = { presetUri: null, kind: 'drumRack', name: nm, parameters: MAC(), chains: Array.from({ length: 16 }, (_, k) => { const c = (t.cells || [])[k], e = c ? MV.cell(c) : copy(TPL.cell); if (!c) e.devices[0].deviceData = { sampleUri: null }; e.drumZoneSettings.receivingNote = 36 + k; return e; }), returnChains: copy(TPL.ret) };
    dev.push(inst, ...(t.fx || [copy(TPL.fx)]));
    const slots = Array.from({ length: 8 }, (_, k) => { const c = t.clips && t.clips[k]; return { hasStop: true, clip: !c ? null : { isPlaying: !!c.on, name: String(c.name || ''), color: t.color == null ? MV.COLS[i] : t.color, isEnabled: true, region: { start: 0, end: c.len, loop: { start: 0, end: c.len, isEnabled: true } }, grooveId: null, stepEditorScrollPosition: 0, envelopes: [], notes: c.notes.map(n => ({ noteNumber: n.noteNumber, startTime: n.startTime, duration: n.duration, velocity: n.velocity, offVelocity: 0 })) } }; });
    return { kind: 'midi', name: '', color: t.color == null ? MV.COLS[i] : t.color, isSelected: i === 0, clipSlots: slots, isNoteRepeatOn: false, noteRepeatRate: '1/16', noteRepeatArpeggio: { style: 'chordRepeat' }, uiOctaveIndex: 4, midiInputMode: 'auto', midiOutputEndpoint: null,
      devices: [{ presetUri: null, kind: 'instrumentRack', name: nm, parameters: MAC(), chains: [{ name: '', color: 0, devices: dev, mixer: strip() }] }], mixer: { pan: r2(clamp(t.pan || 0, -50, 50)), 'solo-cue': !!t.solo, speakerOn: !t.mute, volume: r2(clamp(t.vol || 0, -70, 6)), sends: [] } };
  };
  /* → { files: [{name, data}] en el orden que quiere el Move, fixed, warn } */
  MV.build = function (spec) {
    const files = [], uris = {}, fo = String(spec.folder || 'SampledHead'), seen = new Set(), add = s => { if (!s || !s.data || seen.has(s.file)) return; seen.add(s.file); files.push({ name: 'Samples/' + s.file, data: s.data }); uris['Samples/' + encodeURIComponent(s.file)] = 'ableton:/user-library/Samples/' + encodeURIComponent(fo) + '/' + encodeURIComponent(s.file); };
    const tr = (spec.tracks || []).slice(); while (tr.length < MV.TRACKS) tr.push(null); tr.forEach(t => { if (t) { (t.cells || []).forEach(add); add(t.sampler); } });
    const set = { $schema: 'http://tech.ableton.com/schema/song/1.8.0/song.json', stepEditorResolution: '1/16', tempo: r2(spec.tempo || 120), globalGrooveAmount: 0, rootNote: spec.root || 0, scale: spec.scale || 'Major', melodicLayout: spec.scale ? 'inKey' : 'chromatic', tracks: tr.map(MV.track), returnTracks: [], masterTrack: copy(TPL.master), scenes: Array.from({ length: 8 }, (_, k) => ({ name: String((spec.scenes || [])[k] || '').slice(0, 32), color: null })), grooves: [], metadata: copy(TPL.meta) };
    const R = MV.check(set, files.map(f => f.name)), enc = new TextEncoder(), mb = files.reduce((a, f) => a + f.data.length, 0) / 1048576; if (mb > MV.MAXMB) R.warn.push('Las muestras ocupan ' + Math.round(mb) + ' MB y el Move admite 800 por set');
    files.push({ name: 'Song.abl', data: enc.encode(MV.json(set)) }, { name: 'BundleInfo.json', data: enc.encode(JSON.stringify({ originalSampleUris: uris }, null, 2)) }); return Object.assign(R, { files, set });
  };
  /* zip sin comprimir, con la fecha de hoy (Move Manager lo lee tal cual) */
  MV.zip = function (files) {
    const enc = new TextEncoder(), parts = [], dir = []; let off = 0; const d = new Date(), tm = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, dt = Math.max(0, d.getFullYear() - 1980) << 9 | d.getMonth() + 1 << 5 | d.getDate();
    const T = MV._crc || (MV._crc = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; })), crc = u => { let c = -1; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ c >>> 8; return (c ^ -1) >>> 0; };
    for (const f of files) { const n = enc.encode(f.name), c = crc(f.data), u8 = n.length !== f.name.length ? 0x800 : 0, h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, u8, true); h.setUint16(10, tm, true); h.setUint16(12, dt, true); h.setUint32(14, c, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, n.length, true);
      const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, u8, true); e.setUint16(12, tm, true); e.setUint16(14, dt, true); e.setUint32(16, c, true); e.setUint32(20, f.data.length, true); e.setUint32(24, f.data.length, true); e.setUint16(28, n.length, true); e.setUint32(42, off, true); parts.push(new Uint8Array(h.buffer), n, f.data); dir.push(new Uint8Array(e.buffer), n); off += 30 + n.length + f.data.length; }
    const ds = dir.reduce((a, x) => a + x.length, 0), z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054b50, true); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, ds, true); z.setUint32(16, off, true); const all = [...parts, ...dir, new Uint8Array(z.buffer)], out = new Uint8Array(off + ds + 22); let o = 0; for (const p of all) { out.set(p, o); o += p.length; } return out;
  };
  /* escala de Ableton que tiene esas notas (semitonos desde la raíz); si no hay ninguna igual, la que más comparte */
  const SC = { Major: '024579B', Minor: '023578A', Dorian: '023579A', Mixolydian: '024579A', Lydian: '024679B', Phrygian: '013578A', Locrian: '013568A', 'Whole Tone': '02468A', 'Half-whole Dim.': '0134679A', 'Whole-half Dim.': '0235689B', 'Minor Blues': '03567A', 'Minor Pentatonic': '0357A', 'Major Pentatonic': '02479', 'Harmonic Minor': '023578B', 'Harmonic Major': '024578B', 'Dorian #4': '023679A', 'Phrygian Dominant': '014578A', 'Melodic Minor': '023579B', 'Lydian Augmented': '024689B', 'Lydian Dominant': '024679A', 'Super Locrian': '013468A', '8-Tone Spanish': '0134568A', Bhairav: '014578B', 'Hungarian Minor': '023678B', Hirajoshi: '02378', 'In-Sen': '0157A', Iwato: '0156A', Kumoi: '02379' };
  MV.scaleName = function (iv) {
    const w = [...new Set((iv || []).map(x => ((Math.round(x) % 12) + 12) % 12))].sort((a, b) => a - b), k = w.map(x => '0123456789AB'[x]).join(''); if (!k) return 'Major'; let best = 'Major', q = -99;
    for (const n in SC) { if (SC[n] === k) return n; const same = [...SC[n]].filter(c => k.includes(c)).length, v = 2 * same - SC[n].length - k.length; if (v > q) { q = v; best = n; } } return best;
  };
  /* lo que se le dice a la persona al acabar */
  MV.say = R => (R.warn.length ? R.warn.join('. ') + '. ' : '') + (R.fixed.length ? 'Arreglado para el Move: ' + R.fixed.join(', ') + '.' : '');
  /* ---- «Probar en el Move» (26.12.98): MoveLab, el Move en el ordenador, toca el set con su motor de verdad y devuelve el audio ----
   * o = { data: Uint8Array | Blob, name, cols: [nombre de cada columna], app: async (col, segundos, pista | -1) → { ch: [Float32Array…], sr } para comparar, tracks: [nombres] } */
  const LAB = 'http://localhost:9090', DOC = G.document, PHONE = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);
  MV.lab = {
    url: LAB,
    async alive() { const c = new AbortController(), t = setTimeout(() => c.abort(), 20000); try { const r = await fetch(LAB + '/api/probar', { signal: c.signal }); return r.ok && (await r.json()).movelab === 1; } catch (e) { return false; } finally { clearTimeout(t); } },
    async render(data, col, sec, solo) { const r = await fetch(LAB + '/api/probar?col=' + col + '&sec=' + sec + (solo >= 0 ? '&solo=' + solo : ''), { method: 'POST', body: data }); if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch (e) { } throw new Error(m || 'MoveLab ha contestado ' + r.status); } return r.arrayBuffer(); }
  };
  // nivel total y de graves, medios y agudos, en dB
  MV.lab.measure = async function (x) {
    const n = x.ch[0].length, rms = b => { let s = 0; for (let c = 0; c < b.length; c++) for (let i = 0; i < n; i++) s += b[c][i] * b[c][i]; return 10 * Math.log10(s / n / b.length + 1e-12); };
    const f = async L => { const oc = new OfflineAudioContext(x.ch.length, n, x.sr), b = oc.createBuffer(x.ch.length, n, x.sr); x.ch.forEach((c, i) => b.copyToChannel(c, i)); const s = oc.createBufferSource(); s.buffer = b; let o = s; for (const [t, hz] of L) { const q = oc.createBiquadFilter(); q.type = t; q.frequency.value = hz; q.Q.value = -3.01; o.connect(q); o = q; } o.connect(oc.destination); s.start(); const r = await oc.startRendering(); return rms(x.ch.map((_, i) => r.getChannelData(i))); };
    return [rms(x.ch), await f([['lowpass', 200]]), await f([['highpass', 200], ['lowpass', 2500]]), await f([['highpass', 2500]])];
  };
  MV.probar = function (o) {
    if (!DOC) return; const old = DOC.getElementById('sh-probar'); if (old) old.remove(); const el = (t, x, st) => { const e = DOC.createElement(t); if (x != null) e.textContent = x; if (st) e.style.cssText = st; return e; }, BT = 'min-height:44px;padding:8px 12px;border:0;border-radius:10px;background:#2a2e36;color:#eef0f4;font:600 14px system-ui,sans-serif;cursor:pointer';
    const bg = el('div', null, 'position:fixed;inset:0;z-index:99999;background:#000a;display:flex;align-items:flex-end;justify-content:center;padding:12px;box-sizing:border-box'), box = el('div', null, 'width:100%;max-width:460px;max-height:90vh;overflow:auto;background:#15171c;color:#eef0f4;border-radius:16px;padding:16px;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;font:14px/1.4 system-ui,sans-serif'); bg.id = 'sh-probar'; bg.setAttribute('role', 'dialog'); bg.setAttribute('aria-label', 'Probar en el Move');
    const msg = el('div', '', 'color:#aab0bb'), sel = el('select', null, BT + ';width:100%'), go = el('button', '▶ Oír cómo suena en el Move', BT + ';background:#eef0f4;color:#111'), cmp = el('button', 'Comparar con la app, pista a pista', BT), au = el('audio', null, 'width:100%'), tb = el('div', null, 'overflow-x:auto'), mm = el('button', 'Abrir Move Manager (tu Move por wifi)', BT), x = el('button', 'Cerrar', BT); au.controls = true; au.hidden = true; sel.setAttribute('aria-label', 'Columna');
    let ctx = null, stop = false; const close = () => { stop = true; au.pause(); bg.remove(); if (ctx) ctx.close(); }; x.onclick = close; bg.onclick = e => { if (e.target === bg) close(); };
    (o.cols && o.cols.length ? o.cols : ['La primera']).forEach((n, i) => { if (n != null) { const q = el('option', (i + 1) + ' · ' + n); q.value = i; sel.append(q); } }); if (o.col != null) sel.value = o.col;
    const SEC = 12, f1 = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace('.', ','), on = b => { go.disabled = cmp.disabled = b; go.style.opacity = cmp.style.opacity = b ? .5 : 1; };
    const gone = 'MoveLab no contesta en este ordenador. Ábrelo con «2 Abrir MoveLab» y vuelve a probar. Si el navegador pregunta si esta página puede usar la red local, di que sí.';
    const data = async () => o.data instanceof Blob ? o.data : new Blob([o.data]);
    const dec = async b => { ctx = ctx || new (G.AudioContext || G.webkitAudioContext)(); const a = await ctx.decodeAudioData(b.slice(0)); return { sr: a.sampleRate, ch: Array.from({ length: a.numberOfChannels }, (_, i) => a.getChannelData(i)) }; };
    go.onclick = async () => { on(true); tb.replaceChildren(); msg.textContent = 'Preguntando a MoveLab…'; try { if (!await MV.lab.alive()) { msg.textContent = gone; return; } msg.textContent = 'El Move está tocando el set: tarda unos segundos…'; const w = await MV.lab.render(await data(), +sel.value, SEC, -1); if (stop) return; au.src = URL.createObjectURL(new Blob([w], { type: 'audio/wav' })); au.hidden = false; msg.textContent = 'Así suena con el motor del Move. Lo ha aceptado sin fallos.'; au.play().catch(() => { }); } catch (e) { msg.textContent = e.message; } finally { on(false); } };
    cmp.onclick = async () => {
      on(true); tb.replaceChildren(); msg.textContent = 'Preguntando a MoveLab…'; try {
        if (!await MV.lab.alive()) { msg.textContent = gone; return; } const T = DOC.createElement('table'); T.style.cssText = 'width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:13px'; const row = (L, h) => { const r = DOC.createElement('tr'); L.forEach((v, i) => { const c = el(h ? 'th' : 'td', v, 'padding:6px 4px;border-bottom:1px solid #2a2e36;text-align:' + (i ? 'right' : 'left')); r.append(c); }); T.append(r); }; row(['Move − app, en dB', 'Total', 'Graves', 'Medios', 'Agudos'], 1); tb.append(T); const D = await data(), L = [['Mezcla', -1], ...(o.tracks || []).map((n, i) => [n, i]).filter(q => q[0])]; let bad = [];
        for (const [n, t] of L) { if (stop) return; msg.textContent = 'Comparando: ' + n + '…'; const a = await dec(await MV.lab.render(D, +sel.value, SEC, t)), b = await o.app(+sel.value, SEC, t); if (!b) continue; const N = Math.min(a.ch[0].length / a.sr, b.ch[0].length / b.sr), cut = q => ({ sr: q.sr, ch: q.ch.map(c => c.subarray(0, Math.floor(N * q.sr))) }), A = await MV.lab.measure(cut(a)), B = await MV.lab.measure(cut(b)); if (A[0] < -70 && B[0] < -70) { row([n, 'en silencio', '', '', '']); continue; } row([n, ...A.map((v, i) => f1(v - B[i]))]); if (Math.abs(A[0] - B[0]) > 3) bad.push(n); }
        msg.textContent = bad.length ? 'Más de 3 dB de diferencia en: ' + bad.join(', ') + '.' : 'Todo a menos de 3 dB de la app.';
      } catch (e) { msg.textContent = e.message; } finally { on(false); }
    };
    mm.onclick = () => { G.open('http://move.local', '_blank', 'noopener'); msg.textContent = 'Con el Move encendido y en la misma wifi, arrastra ahí «' + (o.name || 'el set') + '».'; };
    box.append(el('b', 'Probar en el Move', 'font-size:17px')); if (PHONE) { msg.textContent = 'Desde el móvil, sube el set a tu Move con Move Manager. Oírlo aquí con su motor necesita MoveLab, en el ordenador.'; box.append(msg, mm, x); } else { if (!o.cols || o.cols.filter(q => q != null).length < 2) sel.hidden = true; if (!o.app) cmp.hidden = true; msg.textContent = 'MoveLab toca el set con el motor de verdad, sin pasarlo a la máquina.'; box.append(sel, go, cmp, au, msg, tb, mm, x); }
    bg.append(box); DOC.body.append(bg); go.focus(); return close;
  };
  // aviso pequeño al acabar de exportar, para las apps que no tienen ventana final
  MV.offer = function (o) {
    if (!DOC) return; const old = DOC.getElementById('sh-ofrece'); if (old) old.remove(); const w = DOC.createElement('div'); w.id = 'sh-ofrece'; w.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:99998;margin:auto;max-width:420px;display:flex;gap:8px;align-items:center;background:#15171c;color:#eef0f4;border:1px solid #3a3f4a;border-radius:14px;padding:8px;box-shadow:0 8px 30px #0008;font:14px system-ui,sans-serif';
    const b = DOC.createElement('button'), x = DOC.createElement('button'), st = 'min-height:44px;border:0;border-radius:10px;font:600 14px system-ui,sans-serif;cursor:pointer;'; b.textContent = 'Probar en el Move'; b.style.cssText = st + 'flex:1;background:#eef0f4;color:#111'; x.textContent = '✕'; x.setAttribute('aria-label', 'Cerrar'); x.style.cssText = st + 'width:44px;background:#2a2e36;color:#eef0f4'; b.onclick = () => { w.remove(); MV.probar(o); }; x.onclick = () => w.remove(); w.append(b, x); DOC.body.append(w); setTimeout(() => w.remove(), 20000);
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = MV;
})(typeof window !== 'undefined' ? window : globalThis);
