(function () {
  'use strict';

  const cdn = 'https://maxup-fotos.maxups24.workers.dev';
  const originalHost = 'https://i.ibb.co';

  function imgbbPath(value) {
    try {
      let url = new URL(value);
      if (url.hostname === 'images.weserv.nl' || url.hostname === 'wsrv.nl') {
        const original = url.searchParams.get('url') || '';
        url = new URL(/^https?:\/\//i.test(original) ? original : `https://${original}`);
      }
      return url.origin === originalHost && url.pathname !== '/' ? url.pathname : '';
    } catch (error) {
      return '';
    }
  }

  function elegir(value) {
    const map = window.MAXUP_FOTOS_RESPALDADAS;
    if (!map) return value;
    const key = imgbbPath(value);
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
      if (!key.startsWith('/') || key.startsWith('//') || key.includes('\\')) return '';
      return `${originalHost}${key}`;
    } catch (error) {
      return '';
    }
  }

  window.MAXUP_FOTOS = { elegir, origen, esCopia };
})();
