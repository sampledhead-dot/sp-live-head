// Base común de SP Live Head y MPC-Head («mismo código»): copia los archivos compartidos de este repo a ../mpc-head.
// Se editan SIEMPRE aquí (sp-live-head) y se reparten con `node tools/share.js` (o `--check` para ver si difieren).
// Lo propio de cada máquina NO se comparte: js/machine.js, index.html, manifest, sw.js, iconos y
//   SP: js/sp404link.js, js/splink-ext.js, js/sp-device.js · MPC: js/mpc-device.js
// Los formatos de proyecto son comunes (las dos apps abren y exportan proyectos de la SP y de la MPC): sp404.js, spfile.js, mpc.js
const fs = require('fs'), path = require('path');
const SHARED = ['js/core.js', 'js/template.js', 'js/model.js', 'js/als.js', 'js/live.js', 'js/move.js', 'js/audio.js', 'js/midi.js', 'js/library.js',
  'js/export.js', 'js/edit.js', 'js/roll.js', 'js/sampleed.js', 'js/ui.js', 'js/sp404.js', 'js/spfile.js', 'js/mpc.js', 'js/melodee.js', 'js/koala.js', 'js/stretch.js', 'js/screens.js', 'js/padtools.js', 'css/app.css', 'vendor/jszip.min.js', 'vendor/lame.min.js', 'tools/build-standalone.js'];
const from = path.join(__dirname, '..'), to = path.join(from, '..', process.argv.find(a => a.startsWith('--to='))?.slice(5) || 'mpc-head');
const check = process.argv.includes('--check');
let diff = 0;
for (const f of SHARED) {
  const a = fs.readFileSync(path.join(from, f)), p = path.join(to, f);
  const same = fs.existsSync(p) && Buffer.compare(a, fs.readFileSync(p)) === 0;
  if (same) continue;
  diff++;
  if (check) { console.log('distinto:', f); continue; }
  fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, a); console.log('copiado:', f);
}
console.log(check ? (diff ? diff + ' archivo(s) distintos' : 'igual') : diff + ' archivo(s) copiados a ' + to);
process.exitCode = check && diff ? 1 : 0;
