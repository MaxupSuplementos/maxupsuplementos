const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setDefaultResultOrder } = require('node:dns');
const sharp = require('sharp');

const [destination, api] = process.argv.slice(2);
if (!destination || !api) {
  throw new Error('Uso: node tools/respaldar-fotos-catalogo.cjs <carpeta respaldo> <API pública>');
}

setDefaultResultOrder('ipv4first');
const publicDir = path.join(destination, 'public');
const photosDir = path.join(publicDir, 'fotos');
const manifestPath = path.join(destination, 'manifest.json');

function imgbbPath(value) {
  if (typeof value !== 'string' || !value.includes('i.ibb.co')) return '';
  try {
    let url = new URL(value);
    if (url.hostname === 'images.weserv.nl' || url.hostname === 'wsrv.nl') {
      const original = url.searchParams.get('url') || '';
      url = new URL(/^https?:\/\//i.test(original) ? original : `https://${original}`);
    }
    return url.hostname === 'i.ibb.co' && url.pathname !== '/' ? url.pathname : '';
  } catch {
    return '';
  }
}

async function publicCatalog(action, field) {
  const url = new URL(api);
  url.searchParams.set('accion', action);
  const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error(`${action}: HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data[field]) || !data[field].length) {
    throw new Error(`${action}: catálogo vacío o con formato inesperado (${Object.keys(data).join(', ')})`);
  }
  return data[field];
}

function collectUrls(products, category, photos) {
  for (const product of products) {
    const item = [category, product.marca || product.brand, product.codigo, product.nombre || product.name].filter(Boolean).join(' / ');
    function collect(value) {
      if (Array.isArray(value)) return value.forEach(collect);
      if (value && typeof value === 'object') return Object.values(value).forEach(collect);
      const key = imgbbPath(value);
      if (!key) return;
      if (!photos.has(key)) photos.set(key, { urls: new Set(), items: new Set(), categories: new Set() });
      const photo = photos.get(key);
      photo.urls.add(value);
      photo.items.add(item);
      photo.categories.add(category);
    }
    collect(product);
  }
}

async function download(url, timeout) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!/^image\/(?:jpeg|png|webp|gif)\b/i.test(response.headers.get('content-type') || '')) {
    throw new Error('Respuesta sin foto');
  }
  const limit = 18 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > limit) throw new Error('Foto demasiado grande');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('Foto demasiado grande');
    chunks.push(chunk);
  }
  const image = sharp(Buffer.concat(chunks), { limitInputPixels: 40000000 });
  const { width, height } = await image.metadata();
  if (width < 48 || height < 48) throw new Error('Imagen de sustitución pequeña');
  const pixels = await image.clone().flatten({ background: '#ffffff' }).toColourspace('srgb')
    .resize(16, 16, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const color = offset => Array.from(pixels.subarray(offset * 3, offset * 3 + 3));
  const blue = ([r, g, b]) => r >= 10 && r <= 65 && g >= 139 && g <= 188 && b >= 182 && b <= 230;
  const white = ([r, g, b]) => r >= 220 && g >= 220 && b >= 220;
  const whiteCenter = Array.from({ length: 144 }, (_, i) => color(34 + 16 * Math.floor(i / 12) + i % 12)).filter(white).length;
  const blueCount = Array.from({ length: 256 }, (_, i) => color(i)).filter(blue).length;
  if ([0, 15, 240, 255].every(i => blue(color(i))) && blueCount > 176 && whiteCenter >= 2) {
    throw new Error('Imagen de error de ImgBB');
  }
  return image.rotate().resize(1400, 1400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
}

async function savePhoto(key, photo, attempt) {
  const original = `https://i.ibb.co${key}`;
  const proxy = `https://images.weserv.nl/?url=i.ibb.co${key}&w=400&output=webp&q=82`;
  const preferredProxy = Array.from(photo.urls).find(url => url.startsWith('https://images.weserv.nl/')) || proxy;
  const alternate = `https://wsrv.nl/?url=${encodeURIComponent(original)}&w=800&output=webp&q=85`;
  const medium = original.replace(/\.(png|jpe?g|webp)$/i, '.md.$1');
  const small = original.replace(/\.(png|jpe?g|webp)$/i, '.th.$1');
  const sources = [[preferredProxy, original], [original, alternate], [medium, small]][attempt];
  try {
    const bytes = await Promise.any(sources.map((url, index) => (async () => {
      if (index) await new Promise(resolve => setTimeout(resolve, 350));
      return download(url, attempt ? 9500 : 4800);
    })()));
    const filename = `${createHash('sha256').update(bytes).digest('hex').slice(0, 28)}.webp`;
    await fs.writeFile(path.join(photosDir, filename), bytes);
    return { filename };
  } catch (error) {
    return { reason: (error.errors || [error]).map(err => err.message).join(' / ') };
  }
}

async function main() {
  const [supplements, clothing] = await Promise.all([
    publicCatalog('catalogo', 'productos'), publicCatalog('indumentaria', 'prendas'),
  ]);
  const photos = new Map();
  collectUrls(supplements, 'Suplementos', photos);
  collectUrls(clothing, 'Indumentaria', photos);
  if (!photos.size) throw new Error('Ninguna URL de ImgBB encontrada');
  await fs.mkdir(photosDir, { recursive: true });
  const prior = await fs.readFile(manifestPath, 'utf8').then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return {};
  });
  const saved = Object.assign(Object.create(null), prior);
  let queue = [...photos].filter(([key]) => !saved[key]);
  const failures = new Map();
  console.log(`URLs únicas encontradas: ${photos.size}. Ya respaldadas: ${photos.size - queue.length}.`);

  for (const attempt of [0, 1, 2]) {
    let cursor = 0;
    let processed = 0;
    await Promise.all(Array.from({ length: 10 }, async () => {
      while (cursor < queue.length) {
        const [key, photo] = queue[cursor++];
        const result = await savePhoto(key, photo, attempt);
        if (result.filename) {
          saved[key] = result.filename;
          failures.delete(key);
        } else {
          failures.set(key, { foto: `https://i.ibb.co${key}`, productos: [...photo.items], detalle: result.reason });
        }
        if (++processed % 30 === 0 || processed === queue.length) {
          console.log(`Intento ${attempt + 1}: ${processed}/${queue.length}, ${Object.keys(saved).length} verificadas.`);
        }
      }
    }));
    const sorted = Object.fromEntries(Object.entries(saved).sort(([left], [right]) => left.localeCompare(right)));
    await fs.writeFile(manifestPath, JSON.stringify(sorted, null, 2) + '\n');
    await fs.writeFile(path.join(destination, 'fotos-no-recuperadas.json'), JSON.stringify([...failures.values()], null, 2) + '\n');
    queue = queue.filter(([key]) => failures.has(key));
  }

  for (const category of ['Suplementos', 'Indumentaria']) {
    const keys = [...photos].filter(([, photo]) => photo.categories.has(category)).map(([key]) => key);
    console.log(`${category}: ${keys.filter(key => saved[key]).length}/${keys.length} respaldadas.`);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
