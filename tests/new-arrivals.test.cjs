const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const apparel = fs.readFileSync(path.join(root, 'indumentaria.html'), 'utf8');

function photo(name) {
  return `https://example.com/productos/${name}.jpg`;
}

function displayedNames(track) {
  return [...track.innerHTML.matchAll(/class="nuevos-card-name">([^<]*)/g)].map(match => match[1]);
}

function carousel(source, limit, renderer, values) {
  const start = source.indexOf(`var ${limit}=`) >= 0 ? source.indexOf(`var ${limit}=`) : source.indexOf(`var ${limit} =`);
  const end = source.indexOf('// ── CARRUSEL AUTOMATICO', start);
  assert(start > 0 && end > start);
  const section = { style: {} };
  const track = {
    innerHTML: '',
    scrollLeft: 120,
    get children() { return displayedNames(this); },
    insertAdjacentHTML(position, markup) {
      assert.equal(position, 'beforeend');
      this.innerHTML += markup;
    },
  };
  const context = {
    ...values,
    document: { getElementById(id) { return /Track/.test(id) ? track : section; } },
    _initAutoCarousel(el) { el.scrollLeft = 0; },
    _stockProducto_(p) { return p.flavors.reduce((sum, f) => sum + f.stock, 0); },
    _extraerSabor(name) { return { base: name.split(' - ')[0] }; },
    proxyImg(src) { return src; },
    fotoCatalogoProducto(src) { return src; },
    fmt(n) { return String(n); },
  };
  vm.runInNewContext(source.slice(start, end), context);
  const render = () => {
    context[renderer]();
    return displayedNames(track);
  };
  return { context, track, section, render };
}

test('suplementos: fecha de ingresos prevalece sobre el orden del catálogo y conserva 20 productos únicos con stock', () => {
  const products = Array.from({length: 24}, (_, i) => ({
    id: `p${i}`, brand: 'MAXUP', name: `Producto ${i}`, price: 1000, flavors: [{stock:i === 22 ? 0 : 1}],
    img: photo(`producto-${i}`),
  }));
  const feed = products.slice(0, 23).reverse().map(p => ({marca:'maxup', nombre:`${p.name} - Vainilla`}));
  feed.splice(2, 0, {marca:'MAXUP', nombre:'Producto 21 - Chocolate'});
  const {context, render, track} = carousel(app, 'NUEVOS_MAX_SUP', 'renderNuevosIngresos', {PRODUCTS:products, _nuevosServer:feed});
  assert.deepEqual(render(), Array.from({length:20}, (_, i) => `Producto ${21-i}`));
  context._nuevosServer.unshift({marca:'MAXUP', nombre:'Producto 23'});
  const updated = render();
  assert.equal(updated[0], 'Producto 23');
  assert.equal(updated.at(-1), 'Producto 3');
  assert.equal(updated.length, 20);
  assert.equal(track.scrollLeft, 0);
});

test('indumentaria: conserva el género y el código de cada prenda y muestra novedades aunque haya menos de tres', () => {
  const prendas = Array.from({length: 23}, (_, i) => ({
    codigo: `${i}`, marca:'MAXUP', nombre:`Prenda ${i}`, stock:i === 21 ? 0 : 1, precio:1000, genero:i === 22 ? 'H' : 'M',
    imagenes: [photo(`prenda-${i}`)],
  }));
  prendas.unshift({...prendas[20], codigo:'otra', genero:'H'});
  const feed = prendas.slice().reverse();
  const {context, section, render} = carousel(apparel, 'NUEVOS_MAX_I', 'renderNuevosI', {PRODS_ALL:prendas, NUEVOS_SERVER_I:feed, generoA:'M'});
  assert.deepEqual(render(), Array.from({length:20}, (_, i) => `Prenda ${20-i}`));
  context.generoA = 'H';
  assert.deepEqual(render(), ['Prenda 22', 'Prenda 20']);
  assert.equal(section.style.display, 'block');
  context.NUEVOS_SERVER_I = [];
  assert.deepEqual(render(), []);
  assert.equal(section.style.display, 'none');
});

test('suplementos: ignora productos sin foto y recupera su posición original cuando se agrega una', () => {
  const products = Array.from({length: 21}, (_, i) => ({
    id: `p${i}`, brand: 'MAXUP', name: `Producto ${i}`, price: 1000,
    flavors: [{stock:1}], img: photo(`producto-${i}`),
  }));
  products[0].img = '  ';
  products[0].imgs = { Vainilla: '' };
  products[1].img = '';
  products[1].imgs = { Vainilla: '', Chocolate: photo('producto-1-chocolate') };
  products[2].img = '';
  products[2].imgs_gallery = ['', photo('producto-2-galeria')];
  const feed = products.map(p => ({marca:p.brand, nombre:p.name}));
  const { render, track } = carousel(app, 'NUEVOS_MAX_SUP', 'renderNuevosIngresos', {PRODUCTS:products, _nuevosServer:feed});

  assert.deepEqual(render(), products.slice(1).map(p => p.name));
  assert.ok(track.innerHTML.includes('producto-1-chocolate.jpg'));
  assert.ok(track.innerHTML.includes('producto-2-galeria.jpg'));

  products[0].imgs_gallery = [photo('producto-0-galeria')];
  assert.deepEqual(render(), products.slice(0, 20).map(p => p.name));
});

test('indumentaria: ignora prendas sin foto y recupera su posición original cuando se agrega una', () => {
  const prendas = Array.from({length: 21}, (_, i) => ({
    codigo: `${i}`, marca:'MAXUP', nombre:`Prenda ${i}`, stock:1, precio:1000, genero:'M',
    imagenes: [photo(`prenda-${i}`)],
  }));
  prendas[0].img = '';
  prendas[0].imagenes = ['', '  '];
  prendas[1].img = photo('prenda-1');
  prendas[1].imagenes = ['', '  '];
  prendas[2].imagenes = ['  ', photo('prenda-2')];
  const feed = prendas.map(({codigo, marca, nombre}) => ({codigo, marca, nombre}));
  const { render } = carousel(apparel, 'NUEVOS_MAX_I', 'renderNuevosI', {PRODS_ALL:prendas, NUEVOS_SERVER_I:feed, generoA:'M'});

  assert.deepEqual(render(), prendas.slice(1).map(p => p.nombre));

  prendas[0].imagenes = ['', photo('prenda-0')];
  assert.deepEqual(render(), prendas.slice(0, 20).map(p => p.nombre));
});

test('suplementos: prueba las fotos alternativas y rellena el lugar si ninguna carga', () => {
  const products = Array.from({length: 21}, (_, i) => ({
    id: `p${i}`, brand: 'MAXUP', name: `Producto ${i}`, price: 1000,
    flavors: [{stock:1}], img: photo(`producto-${i}`),
  }));
  products[0].imgs_gallery = [photo('producto-0-alternativa')];
  const feed = products.map(p => ({marca:p.brand, nombre:p.name}));
  const { render, track } = carousel(app, 'NUEVOS_MAX_SUP', 'renderNuevosIngresos', {PRODUCTS:products, _nuevosServer:feed});
  assert.deepEqual(render(), products.slice(0, 20).map(p => p.name));

  const card = {
    dataset: { indiceIngreso: '0' }, parentElement: track,
    remove() { track.innerHTML = track.innerHTML.slice(track.innerHTML.indexOf('<div class="nuevos-card"', 1)); },
  };
  const img = { dataset: {}, src: products[0].img, closest: () => card };
  track.scrollLeft = 120;
  track._retirarFotoFallida(img);
  assert.equal(img.src, photo('producto-0-alternativa'));
  assert.deepEqual(displayedNames(track), products.slice(0, 20).map(p => p.name));

  track._retirarFotoFallida(img);
  assert.deepEqual(displayedNames(track), products.slice(1).map(p => p.name));
  assert.equal(track.scrollLeft, 120);
});
