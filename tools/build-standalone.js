// Genera un único archivo HTML con todo dentro (CSS, JS, sh-core, JSZip y lamejs) para probar en local o en el móvil sin servidor.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const version = (fs.readFileSync(path.join(root, 'js', 'core.js'), 'utf8').match(/version: '([^']+)'/) || [])[1] || 'x';
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => '<style>\n' + fs.readFileSync(path.join(root, href), 'utf8') + '\n</style>');
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => '<script>\n' + fs.readFileSync(path.join(root, src), 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>');
const b64 = f => 'data:image/png;base64,' + fs.readFileSync(path.join(root, f)).toString('base64');
html = html.replace(/(src|href)="((?:icon-192|favicon-32|apple-touch-icon)\.png)"/g, (m, a, f) => a + '="' + b64(f) + '"');
html = html.replace(/<link rel="manifest"[^>]*>\n?/, '');
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });
const slug = (fs.readFileSync(path.join(root, 'js', 'machine.js'), 'utf8').match(/slug: '([^']+)'/) || [])[1] || 'sp-live-head';
const file = path.join(out, slug + '-v' + version + '-standalone.html');
fs.writeFileSync(file, html);
console.log('Escrito', file, (html.length / 1024).toFixed(0) + ' KB');
