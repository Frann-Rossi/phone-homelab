'use strict';
// Se carga con `node --require tests/fake-telegram.js pc/bot.js` (solo en los tests).
// Reemplaza fetch: en vez de hablar con Telegram, entrega las actualizaciones de un archivo y anota todo lo que el bot envía.
//   FAKE_UPDATES = archivo JSON con la lista de actualizaciones que "llegan" una sola vez
//   FAKE_OUT     = archivo donde se anota cada llamada a la API (una línea JSON: {method, body})
const fs = require('fs');

const updates = JSON.parse(fs.readFileSync(process.env.FAKE_UPDATES, 'utf8'));
let entregado = false;

// FAKE_SSH = archivo JSON con una lista de respuestas de "ssh" ([{out, err}, ...]); se entregan una por llamada y la última se repite
if (process.env.FAKE_SSH) {
  const cp = require('child_process'), original = cp.execFile;
  let n = 0;
  cp.execFile = function (file, args, opts, cb) {
    if (!/ssh(\.exe)?$/i.test(String(file))) return original.apply(this, arguments);
    const lista = JSON.parse(fs.readFileSync(process.env.FAKE_SSH, 'utf8')), r = lista[Math.min(n++, lista.length - 1)];
    process.nextTick(() => cb(r.err ? Object.assign(new Error('ssh'), { code: 255 }) : null, r.out || '', r.err || ''));
    return { stdin: { on() {}, end() {} } };
  };
}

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
