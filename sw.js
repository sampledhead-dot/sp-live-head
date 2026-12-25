// SP Live Head — service worker: primero la red (para tener siempre la versión nueva) y, sin conexión, la copia guardada.
// Solo borra SUS cachés (todas las apps de Sampled Head comparten el dominio de GitHub Pages).
const C='splivehead-v26.12.102';
const FILES=['./','index.html','manifest.webmanifest','sh-core.js','css/app.css','icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png','favicon-32.png',
 'vendor/jszip.min.js','vendor/lame.min.js','js/machine.js','js/core.js','js/template.js','js/model.js','js/als.js','js/sp404.js','js/mpc.js','js/melodee.js','js/koala.js','js/stretch.js','js/screens.js','js/padtools.js','js/spfile.js','js/live.js','js/sp404link.js','js/splink-ext.js',
 'js/audio.js','js/move.js','js/sp-device.js','js/midi.js','js/library.js','js/export.js','js/edit.js','js/roll.js','js/sampleed.js','js/ui.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.indexOf('splivehead-')===0&&k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==location.origin||u.pathname.indexOf('/sp-live-head/')<0&&u.hostname!=='localhost')return;
e.respondWith(fetch(r).then(res=>{if(res&&res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp));}return res;}).catch(()=>caches.match(r,{ignoreSearch:true})));});
