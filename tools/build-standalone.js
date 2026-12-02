// Genera un único archivo HTML con todo dentro (CSS, JS y JSZip) para probar en local o en el móvil sin servidor.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), www = path.join(root, 'www');
const pkg = require(path.join(root, 'package.json'));
let html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => '<style>\n' + fs.readFileSync(path.join(www, href), 'utf8') + '\n</style>');
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
  const code = fs.readFileSync(path.join(www, src), 'utf8').replace(/<\/script/gi, '<\\/script');
  return '<script>\n' + code + '\n</script>';
});
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });
const file = path.join(out, 'sp-live-head-v' + pkg.version.split('.')[0] + '-standalone.html');
fs.writeFileSync(file, html);
console.log('Escrito', file, (html.length / 1024).toFixed(0) + ' KB');
