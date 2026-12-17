import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../tools/cloudflare-fotos.mjs';

test('respalda fotos nuevas del catálogo y reintenta las que fallan', async context => {
  const storage = new Map();
  const cdn = 'https://maxup-fotos.maxups24.workers.dev';
  const photoURL = path => new Request(`${cdn}/respaldo?foto=${encodeURIComponent(path)}`);
  const now = Date.UTC(2026, 11, 13, 1);
  const staticPhoto = '/existente/foto.jpg';
  const newPhoto = '/alta/foto.jpg';
  const retryPhoto = '/otra/segunda.jpg';
  const bytes = new Uint8Array(2048);
  bytes.set([0x89, 0x50, 0x4e, 0x47]);
  const tried = [];
  let isOnline = false;

  context.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'catalogo.example') {
      if (url.searchParams.get('accion') === 'catalogo') {
        return Response.json({ productos: [{ imagenes: [
          `https://i.ibb.co${staticPhoto}`, `https://i.ibb.co${newPhoto}`,
          'https://otro.example/a/b.jpg',
        ] }] });
      }
      return Response.json({ prendas: [{
        img: `https://i.ibb.co${newPhoto}`,
        imagenes: [`https://images.weserv.nl/?url=i.ibb.co${retryPhoto}&w=400`],
      }] });
    }
    assert.equal(options.redirect, 'manual');
    const original = url.searchParams.get('url') || url.href;
    tried.push(original);
    if (!isOnline && original.includes('/otra/')) return new Response('No disponible', { status: 503 });
    return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
  });

  const env = {
    CATALOGO_API: 'https://catalogo.example/exec',
    ASSETS: { fetch: async () => Response.json({ [staticPhoto]: 'copia.webp' }) },
    FOTOS: {
      get: async key => storage.has(key) ? JSON.parse(storage.get(key).value) : null,
      put: async (key, value, { metadata } = {}) => storage.set(key, { value, metadata }),
      getWithMetadata: async key => storage.get(key) || { value: null, metadata: null },
    },
  };

  await worker.scheduled({ scheduledTime: now }, env);
  const saved = await worker.fetch(photoURL(newPhoto), env);
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(new Uint8Array(await saved.arrayBuffer()), bytes);
  assert.equal(tried.filter(url => url.endsWith(newPhoto)).length, 1);
  assert.ok(tried.every(url => !url.includes(staticPhoto) && !url.includes('otro.example')));
  assert.equal((await worker.fetch(photoURL(retryPhoto), env)).status, 302);

  isOnline = true;
  await worker.scheduled({ scheduledTime: now + 5 * 60 * 1000 }, env);
  assert.equal((await worker.fetch(photoURL(retryPhoto), env)).status, 302);
  await worker.scheduled({ scheduledTime: now + 15 * 60 * 1000 }, env);
  assert.equal((await worker.fetch(photoURL(retryPhoto), env)).status, 200);
  assert.equal(tried.filter(url => url.endsWith(newPhoto)).length, 1);
  assert.equal((await worker.fetch(photoURL('//otro.example/imagen.png'), env)).status, 400);

  const status = await worker.fetch(new Request(`${cdn}/estado-respaldo`), env);
  assert.deepEqual(await status.json(), {
    ultimaRevision: new Date(now + 15 * 60 * 1000).toISOString(), automaticas: 2, pendientes: 0,
  });
});

test('respalda fotos públicas de Cloudinary con una clave propia y conserva el enlace de entrega', async context => {
  const storage = new Map();
  const cdn = 'https://maxup-fotos.maxups24.workers.dev';
  const respaldo = key => new Request(`${cdn}/respaldo?foto=${encodeURIComponent(key)}`);
  const cloudinary = 'https://res.cloudinary.com';
  const path = '/maxup-fotos/image/upload/v123/ropa/prenda.png';
  const original = cloudinary + path;
  const fetchPath = '/maxup-fotos/image/fetch/https://otro.example/ropa.png';
  const privatePath = '/maxup-fotos/image/private/v123/ropa.png';
  const mediaRequests = [];
  const bytes = new Uint8Array(2048);
  bytes.set([0x89, 0x50, 0x4e, 0x47]);

  context.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'catalogo.example') {
      if (url.searchParams.get('accion') === 'catalogo') {
        return Response.json({ productos: [{ imagenes: [
          cloudinary + fetchPath,
          cloudinary + privatePath,
          'https://res.cloudinary.com.otro.example' + path,
          'https://cuenta@res.cloudinary.com' + path,
          `https://images.weserv.nl/?url=${encodeURIComponent(original)}`,
        ] }] });
      }
      return Response.json({ prendas: [{ img: original + '?_a=metadata' }] });
    }
    assert.equal(options.redirect, 'manual');
    mediaRequests.push(url.searchParams.get('url') || url.href);
    if (url.hostname === 'images.weserv.nl') return new Response('No disponible', { status: 503 });
    return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
  });

  const env = {
    CATALOGO_API: 'https://catalogo.example/exec',
    ASSETS: { fetch: async () => Response.json({}) },
    FOTOS: {
      get: async () => null,
      put: async (key, value, { metadata } = {}) => storage.set(key, { value, metadata }),
      getWithMetadata: async key => storage.get(key) || { value: null, metadata: null },
    },
  };

  const key = 'cloudinary:' + path;
  const sinRespaldo = await worker.fetch(respaldo(key), env);
  assert.equal(sinRespaldo.status, 302);
  assert.equal(sinRespaldo.headers.get('Location'), original);
  assert.equal((await worker.fetch(respaldo('cloudinary:' + fetchPath), env)).status, 400);
  assert.equal((await worker.fetch(respaldo('cloudinary:' + privatePath), env)).status, 400);
  assert.deepEqual(mediaRequests, []);

  await worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 17, 15) }, env);
  assert.deepEqual(mediaRequests, [original, original]);
  assert.ok(storage.has('img:' + key));
  assert.equal(storage.has('img:' + path), false);

  const guardada = await worker.fetch(respaldo(key), env);
  assert.equal(guardada.status, 200);
  assert.equal(guardada.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(new Uint8Array(await guardada.arrayBuffer()), bytes);
});
