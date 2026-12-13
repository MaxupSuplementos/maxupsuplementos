const IMGBB = 'https://i.ibb.co';
const PROXY = 'https://images.weserv.nl/';
const ESTATICAS = 'https://maxup-fotos.maxups24.workers.dev/fotos-estaticas.json';
const ESTADO = 'sync:v2';
const MAX_BYTES = 1024 * 1024;
// Dos escrituras de fotos y una de estado cada cinco minutos como máximo.
const POR_TANDA = 2;
const REINTENTAR_EN_MS = 15 * 60 * 1000;

function rutaValida(ruta) {
  return typeof ruta === 'string' && ruta.length < 470 &&
    /^\/[A-Za-z0-9_-]+\/[\x21-\x7e]+$/.test(ruta) && !/[?#\\]/.test(ruta) &&
    new URL(IMGBB + ruta).pathname === ruta;
}

function rutaOriginal(valor) {
  if (typeof valor !== 'string' || !valor.includes('i.ibb.co/')) return '';
  try {
    let url = new URL(valor.trim());
    if (url.hostname === 'images.weserv.nl' || url.hostname === 'wsrv.nl') {
      const original = url.searchParams.get('url') || '';
      url = new URL(/^https?:\/\//i.test(original) ? original : `https://${original}`);
    }
    return url.origin === IMGBB && rutaValida(url.pathname) ? url.pathname : '';
  } catch {
    return '';
  }
}

async function catalogo(api, accion, campo) {
  const url = new URL(api);
  url.searchParams.set('accion', accion);
  const respuesta = await fetch(url, { signal: AbortSignal.timeout(16000) });
  if (!respuesta.ok) throw new Error(`${accion}: HTTP ${respuesta.status}`);
  const datos = await respuesta.json();
  if (!Array.isArray(datos[campo]) || !datos[campo].length) {
    throw new Error(`${accion}: catálogo vacío o incompleto`);
  }
  return datos[campo];
}

function fotosDe(productos) {
  const fotos = new Set();
  for (const producto of productos) {
    const valores = [producto.img, producto.imagen_url, producto.imagenes].flat();
    for (const valor of valores) {
      if (typeof valor !== 'string') continue;
      for (const enlace of valor.split(/[\r\n;]+/)) {
        const ruta = rutaOriginal(enlace);
        if (ruta) fotos.add(ruta);
      }
    }
  }
  return fotos;
}

function optimizada(ruta) {
  return `${PROXY}?url=${encodeURIComponent(IMGBB + ruta)}&w=950&h=950&fit=inside&output=webp&q=85`;
}

function fotoDelCatalogo(ruta) {
  const rutaSegura = ruta.replace(/&/g, '%26').replace(/;/g, '%3B');
  return `${PROXY}?url=i.ibb.co${rutaSegura}&w=400&output=webp&q=82`;
}

function tipoImagen(bytes) {
  const b = new Uint8Array(bytes, 0, 12);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return '';
}

async function traerFoto(ruta) {
  const original = IMGBB + ruta;
  const mediana = original.replace(/\.(png|jpe?g|webp)$/i, '.md.$1');
  const miniatura = original.replace(/\.(png|jpe?g|webp)$/i, '.th.$1');
  for (const url of [optimizada(ruta), fotoDelCatalogo(ruta), original, mediana, miniatura]) {
    try {
      const respuesta = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8500) });
      const tipo = (respuesta.headers.get('content-type') || '').split(';')[0];
      if (!respuesta.ok || !/^image\/(jpeg|png|webp)$/.test(tipo) ||
          Number(respuesta.headers.get('content-length')) > MAX_BYTES) {
        await respuesta.body?.cancel();
        continue;
      }
      const datos = await respuesta.arrayBuffer();
      if (datos.byteLength >= 1024 && datos.byteLength <= MAX_BYTES && tipoImagen(datos) === tipo) {
        return { datos, tipo };
      }
    } catch (error) {
      // Una fuente temporalmente caída se vuelve a intentar en otro turno.
    }
  }
  return null;
}

async function sincronizar(env, ahora) {
  const [suplementos, prendas, estaticas, estadoGuardado] = await Promise.all([
    catalogo(env.CATALOGO_API, 'catalogo', 'productos'),
    catalogo(env.CATALOGO_API, 'indumentaria', 'prendas'),
    env.ASSETS.fetch(ESTATICAS).then(response => {
      if (!response.ok) throw new Error('Falta el índice del respaldo estático');
      return response.json();
    }),
    env.FOTOS.get(ESTADO, 'json'),
  ]);
  const guardadas = estadoGuardado?.guardadas || {};
  const reintentos = {};
  const pendientes = [];
  for (const ruta of fotosDe([...suplementos, ...prendas])) {
    if (Object.hasOwn(estaticas, ruta) || Object.hasOwn(guardadas, ruta)) continue;
    const volver = estadoGuardado?.reintentos?.[ruta] || 0;
    if (volver > ahora) reintentos[ruta] = volver;
    else pendientes.push(ruta);
  }

  const tanda = pendientes.slice(0, POR_TANDA);
  await Promise.all(tanda.map(async ruta => {
    const foto = await traerFoto(ruta);
    if (foto) {
      await env.FOTOS.put('img:' + ruta, foto.datos, { metadata: { tipo: foto.tipo } });
      guardadas[ruta] = ahora;
    } else {
      reintentos[ruta] = ahora + REINTENTAR_EN_MS;
    }
  }));

  const estado = {
    revision: new Date(ahora).toISOString(),
    pendientes: pendientes.length - tanda.length + Object.keys(reintentos).length,
    guardadas,
    reintentos,
  };
  await env.FOTOS.put(ESTADO, JSON.stringify(estado));
  console.log('Respaldo de fotos revisado', { automaticas: Object.keys(guardadas).length, pendientes: estado.pendientes });
}

export default {
  async scheduled(event, env) {
    await sincronizar(env, event.scheduledTime);
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/estado-respaldo') {
      const estado = await env.FOTOS.get(ESTADO, 'json');
      return Response.json({
        ultimaRevision: estado?.revision || null,
        automaticas: Object.keys(estado?.guardadas || {}).length,
        pendientes: estado?.pendientes ?? null,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (url.pathname !== '/respaldo') return env.ASSETS.fetch(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const ruta = url.searchParams.get('foto');
    if (!rutaValida(ruta)) return new Response(null, { status: 400 });
    const copia = await env.FOTOS.getWithMetadata('img:' + ruta, { type: 'stream', cacheTtl: 60 });
    if (!copia.value) {
      return new Response(null, {
        status: 302,
        headers: { 'Location': fotoDelCatalogo(ruta), 'Cache-Control': 'no-store' },
      });
    }
    return new Response(request.method === 'HEAD' ? null : copia.value, {
      headers: {
        'Content-Type': copia.metadata.tipo,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};
