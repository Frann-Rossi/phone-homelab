'use strict';
// Se carga con `node --require tests/fake-telegram.js pc/bot.js` (solo en los tests).
// Reemplaza fetch: en vez de hablar con Telegram, entrega las actualizaciones de un archivo y anota todo lo que el bot envía.
//   FAKE_UPDATES = archivo JSON con la lista de actualizaciones que "llegan" una sola vez
//   FAKE_OUT     = archivo donde se anota cada llamada a la API (una línea JSON: {method, body})
const fs = require('fs');

const updates = JSON.parse(fs.readFileSync(process.env.FAKE_UPDATES, 'utf8'));
let entregado = false;

const responder = (result) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });

global.fetch = async (url, opts = {}) => {
  if (String(url).includes('/file/bot')) return new Response(process.env.FAKE_FILE ? fs.readFileSync(process.env.FAKE_FILE) : 'contenido de prueba');     // descarga de un archivo
  const method = String(url).split('/').pop();
  const body = opts.body ? JSON.parse(opts.body) : {};
  if (method === 'getUpdates') {
    if (!entregado) { entregado = true; return responder(updates); }
    await new Promise((r) => setTimeout(r, 300));       // sin novedades: evita un bucle sin pausa
    return responder([]);
  }
  if (method === 'getFile') return responder({ file_path: 'documents/prueba.txt' });
  fs.appendFileSync(process.env.FAKE_OUT, JSON.stringify({ method, body }) + '\n');
  return responder({});
};
