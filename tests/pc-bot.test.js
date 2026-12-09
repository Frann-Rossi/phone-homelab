'use strict';
// Pruebas del bot de la PC (pc/bot.js) ejecutándolo de verdad, con un Telegram simulado (tests/fake-telegram.js).
// No toca tu configuración ni tu token: todo ocurre en una carpeta temporal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..');
const OWNER = 4242;
const msg = (text, from = OWNER) => ({ update_id: Math.floor(Math.random() * 1e9), message: { from: { id: from }, chat: { id: from, type: 'private' }, text } });
const boton = (data, from = OWNER) => ({ update_id: Math.floor(Math.random() * 1e9), callback_query: { id: 'cb', from: { id: from }, message: { chat: { id: from }, message_id: 7 }, data } });

// Ejecuta el bot con esas actualizaciones y devuelve lo que envió (textos de sendMessage y el resto de llamadas).
async function correrBot(updates, esperados, preparar = () => {}, envExtra = {}, cfgExtra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcbot-'));
  try {
    for (const f of ['bot.js', 'office.js', 'util.js']) fs.copyFileSync(path.join(ROOT, 'pc', f), path.join(dir, f));
    fs.writeFileSync(path.join(dir, 'token'), '123:FAKE');
    fs.mkdirSync(path.join(dir, 'work'));
    preparar(path.join(dir, 'work'));
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
      owner_id: OWNER, workdir: path.join(dir, 'work'), model: '', timeout_sec: 5,
      lock_port: 41000 + Math.floor(Math.random() * 8000), pwsh: 'no-existe', clean_days: 30, ...cfgExtra }));
    fs.writeFileSync(path.join(dir, 'updates.json'), JSON.stringify(updates));
    const out = path.join(dir, 'out.jsonl');
    fs.writeFileSync(out, '');
    const hijo = cp.spawn(process.execPath, ['--require', path.join(__dirname, 'fake-telegram.js'), path.join(dir, 'bot.js')],
      { env: { ...process.env, FAKE_UPDATES: path.join(dir, 'updates.json'), FAKE_OUT: out, APPDATA: path.join(dir, 'sin-appdata'), CUOTAS_FILE: path.join(dir, 'cuotas.json'), ...envExtra }, stdio: 'ignore' });
    const leer = () => fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const inicio = Date.now();
    // +1 por el mensaje de arranque ("PC encendida...")
    while (leer().filter((c) => c.method === 'sendMessage').length < esperados + 1 && Date.now() - inicio < 6000) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));       // por si llega algo de más
    hijo.kill();
    const llamadas = leer();
    return { llamadas, textos: llamadas.filter((c) => c.method === 'sendMessage').map((c) => c.body.text), estado: path.join(dir, 'state.json'), dir };
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
const limpiarDir = (r) => fs.rmSync(r.dir, { recursive: true, force: true });
const hay = (textos, trozo) => textos.some((t) => t.includes(trozo));

test('comandos sencillos', async () => {
  const r = await correrBot([msg('/ayuda'), msg('/estado'), msg('/nuevo'), msg('/parar'), msg('/comando-raro')], 5);
  try {
    assert.ok(hay(r.textos, '/sesiones'), 'la ayuda lista /sesiones');
    assert.ok(hay(r.textos, 'PC encendida.\nOcupado: no'));
    assert.ok(hay(r.textos, 'empieza una sesión nueva'));
    assert.ok(hay(r.textos, 'No hay nada en curso'));
    assert.ok(hay(r.textos, 'No entiendo ese comando'));
  } finally { limpiarDir(r); }
});

test('/modelo con nombre válido lo guarda y con formato inválido lo rechaza', async () => {
  const r = await correrBot([msg('/modelo opencode/big-pickle'), msg('/modelo esto no vale')], 2);
  try {
    assert.ok(hay(r.textos, 'Modelo: opencode/big-pickle'));
    assert.ok(hay(r.textos, 'Formato inválido'));
    assert.strictEqual(JSON.parse(fs.readFileSync(r.estado, 'utf8')).model, 'opencode/big-pickle');
  } finally { limpiarDir(r); }
});

test('/limpiar valida los días y avisa si no hay nada', async () => {
  const r = await correrBot([msg('/limpiar abc'), msg('/limpiar 30')], 2);
  try {
    assert.ok(hay(r.textos, 'Uso: /limpiar'));
    assert.ok(hay(r.textos, 'No hay nada sin usar'));
  } finally { limpiarDir(r); }
});

test('botones: cancelar, listas vencidas y confirmaciones vencidas', async () => {
  const r = await correrBot([boton('no'), boton('mod:0:1'), boton('lim:30:1'), boton('s1:ses_abc:1'), boton('sall:1'), boton('ses:1')], 6);
  try {
    assert.ok(hay(r.textos, 'Cancelado, no borré nada'));
    assert.ok(hay(r.textos, 'Mandá /modelo de nuevo'));
    assert.ok(hay(r.textos, 'Mandá /limpiar de nuevo'));
    assert.strictEqual(r.textos.filter((t) => t.includes('Mandá /sesiones de nuevo')).length, 3);
  } finally { limpiarDir(r); }
});

test('/sesiones sin OpenCode instalado avisa en vez de fallar', async () => {
  const r = await correrBot([msg('/sesiones')], 1);
  try { assert.ok(hay(r.textos, 'No pude leer las sesiones de OpenCode')); } finally { limpiarDir(r); }
});

test('/cuotas: sin archivo avisa; con archivo muestra el porcentaje', async () => {
  const r = await correrBot([msg('/cuotas')], 1);
  try { assert.ok(hay(r.textos, 'No pude leer las cuotas')); } finally { limpiarDir(r); }
  const q = { name: 'Claude', plan: 'Team', limits: [{ label: 'Weekly', percent: 17, resetsAt: Date.now() + 3600000 }], updatedAt: Date.now() };
  const r2 = await correrBot([msg('/cuotas')], 1, (work) => fs.writeFileSync(path.join(work, '..', 'cuotas.json'), JSON.stringify(q)));
  try { assert.ok(hay(r2.textos, 'Weekly: 17% usado')); } finally { limpiarDir(r2); }
});

test('un archivo solo se guarda: no llama al modelo, ni con texto de acompañamiento', async () => {
  const doc = (caption) => ({ update_id: Math.floor(Math.random() * 1e9), message: { from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, caption,
    document: { file_id: 'f1', file_name: 'apunte.txt', file_size: 10 } } });
  const r = await correrBot([doc(undefined), doc('resumime esto por favor')], 2);
  try {
    assert.strictEqual(r.textos.filter((t) => !t.startsWith('En cola')).length, 3);   // arranque + 2 confirmaciones, nada más
    assert.strictEqual(r.textos.filter((t) => t.includes('No usé la IA')).length, 2);
    assert.ok(hay(r.textos, 'no se usó: mandalo como mensaje aparte'));
    assert.strictEqual(fs.readdirSync(path.join(r.dir, 'work', 'archivos')).length, 2);
  } finally { limpiarDir(r); }
});

test('vigilancia del celular: avisa cuando deja de dar señales (a la 2.ª falla) y cuando vuelve', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sshfake-'));
  const lista = path.join(dir, 'ssh.json');
  // 2 comprobaciones con el latido viejo (500 s) y después bien (5 s)
  fs.writeFileSync(lista, JSON.stringify([{ out: '500' }, { out: '500' }, { out: '500' }, { out: '5' }]));
  const r = await correrBot([], 2, () => {}, { FAKE_SSH: lista }, { reminders_ssh: 'celular', watch_phone_min: 0.01, watch_stale_sec: 180 });
  try {
    assert.ok(hay(r.textos, 'no da señales hace 8 min'), 'avisa la caída');
    assert.ok(hay(r.textos, 'volvió a dar señales'), 'avisa que volvió');
    assert.strictEqual(r.textos.filter((t) => t.includes('no da señales')).length, 1, 'el aviso de caída es uno solo');
  } finally { limpiarDir(r); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('vigilancia del celular: con Termux cerrado (conexión rechazada) lo dice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sshfake-'));
  const lista = path.join(dir, 'ssh.json');
  fs.writeFileSync(lista, JSON.stringify([{ err: 'ssh: connect to host 192.168.0.143 port 8022: Connection refused' }]));
  const r = await correrBot([], 1, () => {}, { FAKE_SSH: lista }, { reminders_ssh: 'celular', watch_phone_min: 0.01 });
  try { assert.ok(hay(r.textos, 'Android cerró Termux')); } finally { limpiarDir(r); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('solo responde al dueño', async () => {
  const r = await correrBot([msg('/estado', 999), boton('no', 999), msg('/estado')], 1);
  try {
    assert.strictEqual(r.textos.filter((t) => t.startsWith('PC encendida.\nOcupado')).length, 1);   // solo el del dueño
    assert.ok(!hay(r.textos, 'Cancelado'));
  } finally { limpiarDir(r); }
});

test('/limpiar ofrece borrar con botones y no borra hasta confirmar', async () => {
  let archivo;
  const r = await correrBot([msg('/limpiar 0')], 1, (work) => { archivo = path.join(work, 'viejo.txt'); fs.writeFileSync(archivo, 'hola'); });
  try {
    const oferta = r.llamadas.find((c) => c.method === 'sendMessage' && c.body.reply_markup);
    assert.ok(oferta, 'manda botones de confirmación');
    assert.ok(oferta.body.text.includes('viejo.txt'));
    assert.match(oferta.body.reply_markup.inline_keyboard[0][0].callback_data, /^lim:0:\d+$/);
    assert.ok(fs.existsSync(archivo), 'todavía no se borró nada');
  } finally { limpiarDir(r); }
});

test('el botón de confirmar /limpiar borra lo ofrecido', async () => {
  let archivo;
  const ahora = Math.floor(Date.now() / 1000);
  const r = await correrBot([boton('lim:0:' + ahora)], 1, (work) => { archivo = path.join(work, 'viejo.txt'); fs.writeFileSync(archivo, 'hola'); });
  try {
    assert.ok(hay(r.textos, 'borré 1 elemento'));
    assert.ok(!fs.existsSync(archivo));
  } finally { limpiarDir(r); }
});

test('un PDF se guarda en archivos/ y su texto en archivos/texto/, sin llamar al modelo', async (t) => {
  try { cp.execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch (e) { if (e.code === 'ENOENT') return t.skip('no hay pdftotext'); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfbot-'));
  const pdf = path.join(tmp, 'x.pdf');
  fs.writeFileSync(pdf, require('./pdf-minimo.js')('Texto de prueba del PDF'));
  const doc = { update_id: 1, message: { from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, document: { file_id: 'f1', file_name: 'Mi Apunte.pdf', file_size: 100 } } };
  const r = await correrBot([doc], 1, () => {}, { FAKE_FILE: pdf });
  try {
    const dir = path.join(r.dir, 'work', 'archivos');
    assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.pdf')).length, 1);
    assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.txt')), 'el .txt no queda mezclado con los originales');
    const txts = fs.readdirSync(path.join(dir, 'texto'));
    assert.strictEqual(txts.length, 1);
    assert.match(fs.readFileSync(path.join(dir, 'texto', txts[0]), 'utf8'), /Texto de prueba del PDF/);
    assert.strictEqual(txts[0].replace(/\.txt$/, ''), fs.readdirSync(dir).find((f) => f.endsWith('.pdf')).replace(/\.pdf$/, ''), 'mismo nombre que el original');
    assert.ok(hay(r.textos, 'Texto extraído en') && hay(r.textos, 'No usé la IA'));
  } finally { limpiarDir(r); fs.rmSync(tmp, { recursive: true, force: true }); }
});
