const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const apparel = fs.readFileSync(path.join(root, 'indumentaria.html'), 'utf8');

function carousel(source, limit, renderer, values) {
  const start = source.indexOf(`var ${limit}=`) >= 0 ? source.indexOf(`var ${limit}=`) : source.indexOf(`var ${limit} =`);
  const end = source.indexOf('// ── CARRUSEL AUTOMATICO', start);
  assert(start > 0 && end > start);
  const section = { style: {} };
  const track = { innerHTML: '', scrollLeft: 120 };
  const context = {
    ...values,
    document: { getElementById(id) { return /Track/.test(id) ? track : section; } },
    _initAutoCarousel(el) { el.scrollLeft = 0; },
    _stockProducto_(p) { return p.flavors.reduce((sum, f) => sum + f.stock, 0); },
    _extraerSabor(name) { return { base: name.split(' - ')[0] }; },
    proxyImg() { return ''; }, fmt(n) { return String(n); },
  };
  vm.runInNewContext(source.slice(start, end), context);
  const render = () => {
    context[renderer]();
    return [...track.innerHTML.matchAll(/class="nuevos-card-name">([^<]*)/g)].map(match => match[1]);
  };
  return { context, track, section, render };
}

test('suplementos: fecha de ingresos prevalece sobre el orden del catálogo y conserva 20 productos únicos con stock', () => {
  const products = Array.from({length: 24}, (_, i) => ({
    id: `p${i}`, brand: 'MAXUP', name: `Producto ${i}`, price: 1000, flavors: [{stock:i === 22 ? 0 : 1}],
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
