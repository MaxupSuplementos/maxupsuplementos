(function () {
  'use strict';

  const cdn = 'https://maxup-fotos.maxups24.workers.dev';
  const imgbb = 'https://i.ibb.co';
  const cloudinary = 'https://res.cloudinary.com';
  const prefijoCloudinary = 'cloudinary:';

  function rutaCloudinaryValida(ruta) {
    return ruta.length + prefijoCloudinary.length < 470 &&
      /^\/[A-Za-z0-9_-]+\/image\/upload\/[\x21-\x7e]+$/.test(ruta) &&
      !/[?#\\]/.test(ruta) && new URL(cloudinary + ruta).pathname === ruta;
  }

  function claveOriginal(value) {
    try {
      let url = new URL(value);
      if (url.hostname === 'images.weserv.nl' || url.hostname === 'wsrv.nl') {
        const original = url.searchParams.get('url') || '';
        url = new URL(/^https?:\/\//i.test(original) ? original : `https://${original}`);
      }
      if (url.username || url.password) return '';
      if (url.origin === imgbb && url.pathname !== '/') return url.pathname;
      if (url.origin === cloudinary && rutaCloudinaryValida(url.pathname)) return prefijoCloudinary + url.pathname;
      return '';
    } catch (error) {
      return '';
    }
  }

  function elegir(value) {
    const map = window.MAXUP_FOTOS_RESPALDADAS;
    if (!map) return value;
    const key = claveOriginal(value);
    if (!key) return value;
    if (!Object.hasOwn(map, key)) return `${cdn}/respaldo?foto=${encodeURIComponent(key)}`;
    // El fragmento permite recuperar el original y no se envía al servidor.
    return `${cdn}/fotos/${map[key]}#${encodeURIComponent(key)}`;
  }

  function esCopia(value) {
    return typeof value === 'string' &&
      (value.startsWith(`${cdn}/fotos/`) || value.startsWith(`${cdn}/respaldo?foto=`));
  }

  function origen(value) {
    if (!esCopia(value)) return '';
    try {
      const url = new URL(value);
      const key = url.pathname === '/respaldo' ? url.searchParams.get('foto') : decodeURIComponent(url.hash.slice(1));
      if (!key) return '';
      if (key.startsWith(prefijoCloudinary)) {
        const ruta = key.slice(prefijoCloudinary.length);
        return rutaCloudinaryValida(ruta) ? cloudinary + ruta : '';
      }
      if (!key.startsWith('/') || key.startsWith('//') || key.includes('\\')) return '';
      return `${imgbb}${key}`;
    } catch (error) {
      return '';
    }
  }

  window.MAXUP_FOTOS = { elegir, origen, esCopia };
})();
