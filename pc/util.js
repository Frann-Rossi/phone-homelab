'use strict'
// Funciones puras del bot de la PC (sin leer token ni config), para poder probarlas.

// Nombre seguro: sin acentos, espacios ni símbolos (la ruta viaja por la línea de comandos de Windows y los espacios la cortan).
function limpio(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.]+/g, '_').replace(/^[._]+|[._]+$/g, '');
}

module.exports = { limpio };
