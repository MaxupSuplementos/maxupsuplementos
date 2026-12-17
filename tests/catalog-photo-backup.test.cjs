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

test('usa el respaldo de Cloudinary solo para fotos públicas de entrega directa', () => {
  const cdn = 'https://maxup-fotos.maxups24.workers.dev';
  const cloudinary = 'https://res.cloudinary.com';
  const path = '/maxup-fotos/image/upload/c_limit,w_900/v123/ropa/prenda.jpg';
  const original = cloudinary + path;
  const window = { MAXUP_FOTOS_RESPALDADAS: {} };
  vm.runInNewContext(source, { window, URL });
  const { elegir, origen, esCopia } = window.MAXUP_FOTOS;

  const respaldo = `${cdn}/respaldo?foto=${encodeURIComponent('cloudinary:' + path)}`;
  assert.equal(elegir(original + '?_a=metadata'), respaldo);
  assert.equal(elegir(`https://images.weserv.nl/?url=${encodeURIComponent(original)}`), respaldo);
  assert.equal(origen(respaldo), original);
  assert.equal(esCopia(respaldo), true);

  for (const enlace of [
    `${cloudinary}/maxup-fotos/image/fetch/https://otro.example/imagen.jpg`,
    `${cloudinary}/maxup-fotos/image/private/v123/prenda.jpg`,
    `${cloudinary}/maxup-fotos/video/upload/v123/prenda.mp4`,
    `https://res.cloudinary.com.otro.example${path}`,
    `https://cuenta@res.cloudinary.com${path}`,
    `http://res.cloudinary.com${path}`,
  ]) assert.equal(elegir(enlace), enlace);
  assert.equal(origen(`${cdn}/respaldo?foto=${encodeURIComponent('cloudinary:/maxup/image/fetch/https://otro.example/a.jpg')}`), '');
});
