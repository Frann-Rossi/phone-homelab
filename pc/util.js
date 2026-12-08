'use strict'
// Funciones puras del bot de la PC (sin leer token ni config), para poder probarlas.

// Nombre seguro: sin acentos, espacios ni símbolos (la ruta viaja por la línea de comandos de Windows y los espacios la cortan).
function limpio(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.]+/g, '_').replace(/^[._]+|[._]+$/g, '');
}

// Salida de "opencode session list --format table": una sesión por línea, "id<TAB>título<TAB>fecha".
// La fecha se acorta ("8/12/2026, 8:14:08 p.m." -> "8/12 8:14 p.m."). Las líneas que no tienen ese formato se ignoran.
function parseSesiones(texto) {
  const l = [];
  for (const linea of String(texto).split('\n')) {
    const m = /^(ses_\w+)\t(.*?)\t(.*)$/.exec(linea.replace(/\r$/, ''));
    if (m) l.push({ id: m[1], title: m[2], fecha: m[3].replace(/\/\d{4},/, '').replace(/:\d\d\s/, ' ') });
  }
  return l;
}

module.exports = { limpio, parseSesiones };
