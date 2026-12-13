const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'assets/catalogo-fotos.js'), 'utf8');

test('prioriza una copia verificada de ImgBB y conserva el destino original', () => {
  const imagePath = '/demo/prenda.jpg';
  const original = `https://i.ibb.co${imagePath}`;
  const filename = '0123456789abcdef0123456789ab.webp';
  const window = { MAXUP_FOTOS_RESPALDADAS: { [imagePath]: filename } };
  vm.runInNewContext(source, { window, URL });
  const { elegir, origen, esCopia } = window.MAXUP_FOTOS;
  const mirror = elegir(original);
  assert.equal(mirror, `https://maxup-fotos.maxups24.workers.dev/fotos/${filename}#%2Fdemo%2Fprenda.jpg`);
  assert.equal(elegir(`https://images.weserv.nl/?url=i.ibb.co${imagePath}&w=400`), mirror);
  assert.equal(elegir(`https://wsrv.nl/?url=${encodeURIComponent(original)}`), mirror);
  assert.equal(origen(mirror), original);
  assert.equal(esCopia(mirror), true);
  assert.equal(origen(mirror.replace('%2Fdemo', '%2F%2Fotra-web')), '');
  const newPhoto = elegir('https://i.ibb.co/pendiente/otra.jpg');
  assert.equal(newPhoto, 'https://maxup-fotos.maxups24.workers.dev/respaldo?foto=%2Fpendiente%2Fotra.jpg');
  assert.equal(origen(newPhoto), 'https://i.ibb.co/pendiente/otra.jpg');
  assert.equal(elegir(`https://otra-web.example${imagePath}`), `https://otra-web.example${imagePath}`);
  delete window.MAXUP_FOTOS_RESPALDADAS;
  assert.equal(elegir(original), original);
});
