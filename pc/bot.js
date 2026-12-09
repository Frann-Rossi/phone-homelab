'use strict';
// Bot de Telegram que corre en la PC y maneja OpenCode con una cuenta de Windows limitada.
// Solo responde al dueño. Solo existe mientras la PC está encendida (arranca con Windows).
const fs = require('fs');
const path = require('path');
const net = require('net');
const cp = require('child_process');
const { officeText, pdfText } = require('./office.js');
const { limpio, parseSesiones, formatCuotas, estadoCelular, vigilancia } = require('./util.js');

const DIR = __dirname;
const TOKEN = fs.readFileSync(path.join(DIR, 'token'), 'utf8').trim();
const CFG = JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8'));
const STATE_FILE = path.join(DIR, 'state.json');
const LOG_FILE = path.join(DIR, 'bot.log');
const WORK_BOT = path.join(CFG.workdir, '.bot');
const API = `https://api.telegram.org/bot${TOKEN}/`;

function log(...a) {
  const line = `${new Date().toISOString().replace('T', ' ').slice(0, 19)} ${a.join(' ')}\n`;
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1e6) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    fs.appendFileSync(LOG_FILE, line);
  } catch {}
}

let state = { cont: false, model: CFG.model || '' };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
const saveState = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state));

async function api(method, body) {
  const r = await fetch(API + method, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(((body && body.timeout) || 0) * 1000 + 20000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`${method}: ${j.description}`);
  return j.result;
}

async function send(text) {
  text = String(text || '').trim() || '(sin respuesta)';
  for (let i = 0; i < text.length; i += 3800) {
    try { await api('sendMessage', { chat_id: CFG.owner_id, text: text.slice(i, i + 3800) }); }
    catch (e) { log('sendMessage error:', e.message); }
  }
}

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\r/g, '');

// Los botones llevan la hora (en segundos) en que se mostraron: pasados 10 minutos ya no valen.
const nowSec = () => Math.floor(Date.now() / 1000);
const vencido = (ts) => nowSec() - Number(ts) > 600;
// Respuesta común cuando hay un pedido en curso; devuelve true si estaba ocupado.
async function ocupado(msg = 'Estoy ocupado con un pedido. Probá de nuevo cuando termine.') {
  if (!job) return false;
  await send(msg);
  return true;
}
const p2 = (n) => String(n).padStart(2, '0');
const NO_LEE_SESIONES = 'No pude leer las sesiones de OpenCode.';

// ---- ejecución de un pedido en OpenCode (cuenta limitada) ----
let job = null; // { id, stopFile }
const MODOS_CONSULTA = ['models', 'sessions', 'session-delete'];     // no llaman al modelo: son consultas rápidas a OpenCode

function runJob(prompt, mode = 'run', attach = '') {
  return new Promise((resolve) => {
    fs.mkdirSync(WORK_BOT, { recursive: true });
    const id = Date.now().toString(36);
    const promptFile = path.join(WORK_BOT, `p-${id}.txt`);
    const out = path.join(WORK_BOT, `o-${id}.txt`);
    const stopFile = path.join(WORK_BOT, 'stop');
    fs.writeFileSync(promptFile, prompt, 'utf8');
    job = { id, stopFile };
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, 'run-as-bot.ps1'),
      '-PromptFile', promptFile, '-Cont', state.cont ? '1' : '0', '-Model', state.model || 'default',
      '-Timeout', String(MODOS_CONSULTA.includes(mode) ? 90 : CFG.timeout_sec), '-Out', out, '-StopFile', stopFile, '-Mode', mode, '-Attach', attach || 'none'];
    const ps = CFG.pwsh;
    const child = cp.spawn(ps, args, { windowsHide: true, stdio: 'ignore' });
    let terminado = false;
    const terminar = (falloLanzar = '') => {            // 'exit' y 'error' pueden llegar los dos: se resuelve una sola vez
      if (terminado) return;
      terminado = true;
      const rd = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
      const texto = stripAnsi(rd(out)).trim();
      const err = stripAnsi(rd(out + '.err')).trim() || falloLanzar;
      const status = rd(out + '.status').trim();
      for (const f of [promptFile, out, out + '.err', out + '.status', out + '.inner', out + '.inner.err', stopFile]) { try { fs.unlinkSync(f); } catch {} }
      job = null;
      resolve({ texto, err, status });
    };
    child.on('exit', () => terminar());
    child.on('error', (e) => { log('no pude lanzar PowerShell:', e.message); terminar('No pude lanzar PowerShell: ' + e.message); });
  });
}

// ---- archivos (imágenes y documentos): se guardan en la carpeta de trabajo y se adjuntan al pedido (--file) ----
const IMG_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const OFFICE_EXT = ['.docx', '.xlsx', '.pptx'];              // se extrae el texto a archivos/texto/
// programas y accesos que Windows ejecuta al abrirlos: no se guardan
const BLOCK_EXT = ['.exe', '.msi', '.dll', '.scr', '.com', '.bat', '.cmd', '.vbs', '.vbe', '.jse', '.wsf', '.wsh', '.hta', '.lnk', '.reg', '.pif', '.msc', '.cpl', '.jar', '.apk'];

function fileOf(msg) {
  if (msg.photo && msg.photo.length) { const p = msg.photo[msg.photo.length - 1]; return { file_id: p.file_id, size: p.file_size, kind: 'img' }; }
  const d = msg.document || msg.audio || msg.video || msg.voice;
  if (!d) return null;
  if (/^image\//.test(d.mime_type || '')) return { file_id: d.file_id, size: d.file_size, kind: 'img' };
  return { file_id: d.file_id, size: d.file_size, kind: 'doc', name: d.file_name || (msg.voice ? 'audio-de-voz' : msg.video ? 'video' : msg.audio ? 'audio' : '') };
}

async function handleFile(f, caption) {
  if (await ocupado('Estoy ocupado con otro pedido. Usá /parar para cancelarlo.')) return;
  const esImg = f.kind === 'img';
  if (f.size && f.size > 20e6) { await send('El archivo es demasiado grande (máximo 20 MB).'); return; }
  let file, ext;
  try {
    const info = await api('getFile', { file_id: f.file_id });
    ext = (path.extname(f.name || '') || path.extname(info.file_path || '') || (esImg ? '.jpg' : '')).toLowerCase().replace(/[^.\w]/g, '');
    if (esImg && !IMG_EXT.includes(ext)) { await send('Solo puedo leer imágenes JPG, PNG, WEBP o GIF.'); return; }
    if (BLOCK_EXT.includes(ext)) { await send(`No guardo archivos ${ext}: son programas o accesos directos que Windows ejecuta.`); return; }
    const r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${info.file_path}`, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    // se conservan (no se borran solas; /limpiar los trata como cualquier archivo)
    const dir = path.join(CFG.workdir, esImg ? 'imagenes' : 'archivos');
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date();
    const sello = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    // nombre seguro: sin acentos, espacios ni símbolos (la ruta viaja por la línea de comandos de Windows y los espacios la cortan)
    const base = esImg ? 'foto' : (limpio(path.basename(f.name || 'archivo', path.extname(f.name || ''))).slice(0, 60) || 'archivo');
    file = path.join(dir, `${base}-${sello}${ext}`);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base}-${sello}-${n}${ext}`);   // mismo nombre en el mismo segundo: no se pisan
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  } catch (e) { log('archivo error:', e.message); await send('No pude descargar el archivo.'); return; }
  log(esImg ? 'imagen' : 'archivo', 'recibido:', ext || '(sin extensión)', fs.statSync(file).size, 'bytes');

  // Un archivo NUNCA llama al modelo: solo se guarda (y se extrae su texto, que no usa IA). Para preguntar por él, se escribe aparte.
  let txt = '', nota = '';
  // el texto extraído va aparte (archivos/texto/), con el mismo nombre que el original, para que no se mezcle con los archivos
  const guardarTexto = (texto) => {
    const d = path.join(path.dirname(file), 'texto');
    fs.mkdirSync(d, { recursive: true });
    txt = path.join(d, path.basename(file, ext) + '.txt');
    fs.writeFileSync(txt, texto, 'utf8');
  };
  if (ext === '.pdf') {
    // el texto se extrae siempre: así después se puede preguntar con cualquier modelo, aunque no lea PDF
    const texto = pdfText(file, CFG.pdftotext);
    if (texto) guardarTexto(texto);
    else nota = 'No pude extraer su texto (¿escaneo?).';
  } else if (OFFICE_EXT.includes(ext)) {
    fs.mkdirSync(WORK_BOT, { recursive: true });
    const texto = officeText(file, WORK_BOT);
    if (texto) guardarTexto(texto);
    else nota = 'No pude extraer su texto.';
  } else if (ext === '.doc' || ext === '.xls' || ext === '.ppt') nota = 'Es un formato viejo de Office que no sé convertir a texto.';
  await send(`${esImg ? 'Imagen' : 'Archivo'} guardado en ${file}\n` + (txt ? `Texto extraído en ${txt}\n` : nota ? nota + '\n' : '') +
    'No usé la IA (no gasté tokens). Cuando quieras algo puntual, preguntame mencionando el nombre del archivo y recién ahí lo consulto.' +
    (caption ? '\n(El texto que mandaste con el archivo no se usó: mandalo como mensaje aparte.)' : ''));
}

// ---- recordatorios: no los resuelve el modelo, se los pasa al bot del celular (que los guarda y avisa a la hora) ----
// Requiere en config.json: "reminders_ssh" (alias SSH del celular) y opcionalmente "reminders_cmd". La frase viaja por stdin, nunca por la línea de comandos.
const RECORD_RE = /\b(recordame|recordarme|recuerdame|recordatorios?|avisame|agendame)\b/i;
const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
// el ssh de Windows si existe (el de Git no siempre ve la clave); si no, el del PATH
function sshExe() {
  const winSsh = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return fs.existsSync(winSsh) ? winSsh : 'ssh';
}
async function recordatorioCelular(text) {   // true si lo atendió
  if (!CFG.reminders_ssh || !RECORD_RE.test(sinAcentos(text))) return false;
  const r = await new Promise((resolve) => {
    const child = cp.execFile(sshExe(), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', CFG.reminders_ssh, CFG.reminders_cmd || 'python ~/j6bot/bot.py', '--recordar'],
      { timeout: 20000, windowsHide: true }, (err, out, errout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(out).trim(), err: String(errout).trim() }));
    child.stdin.on('error', () => {});
    child.stdin.end(text);
  });
  log('recordatorio -> celular: código', r.code);
  if (r.code === 3) return false;            // el celular dijo que no era un recordatorio: sigue el camino normal
  if (r.code === 0 || r.code === 2) { await send(r.out || 'Listo.'); return true; }
  log('recordatorio error:', r.err.slice(0, 200));
  await send('No pude hablar con el celular para crear el recordatorio (¿está encendido y en la red?). No se creó nada.');
  return true;
}

// ---- vigilancia del bot del celular: si deja de dar señales, avisa por Telegram (y avisa cuando vuelve) ----
// Solo vigila mientras esta PC está encendida (el celular no puede avisar su propia caída). Usa "reminders_ssh" de este config.json.
// Opcionales: "watch_phone_min" (cada cuántos minutos comprueba; por defecto 5; 0 = no vigilar), "watch_stale_sec" (latido más viejo que
// esto = caído; por defecto 180) y "watch_heartbeat" (archivo de latido en el celular; por defecto ~/j6bot/heartbeat).
function consultarCelular() {
  const hb = CFG.watch_heartbeat || '~/j6bot/heartbeat';
  const remoto = 'F=' + hb + '; [ -s $F ] || { echo NOFILE; exit 0; }; echo $(( $(date +%s) - $(cut -d. -f1 $F) ))';
  return new Promise((resolve) => {
    cp.execFile(sshExe(), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', CFG.reminders_ssh, remoto],
      { timeout: 25000, windowsHide: true }, (err, out, errout) => resolve({ out: String(out), err: String(errout) || (err && err.killed ? 'timed out' : '') }));
  });
}
let celular = { fallas: 0, avisado: false };
async function vigilarCelular() {
  const c = await consultarCelular();
  const r = estadoCelular(c.out, c.err, Number(CFG.watch_stale_sec) || 180);
  if (r.sinDato) log('celular: el bot no tiene archivo de latido todavía (versión vieja), no se vigila');
  const v = vigilancia(celular, r);
  celular = v.estado;
  if (!r.ok) log('celular: falla', celular.fallas, '-', r.motivo);
  if (v.aviso) log('celular: aviso', v.aviso);
  if (v.aviso === 'caida') await send('⚠️ ' + r.motivo + '\nSigo comprobando y te aviso cuando vuelva.');
  else if (v.aviso === 'vuelta') await send('✅ El bot del celular volvió a dar señales.');
}
function iniciarVigilancia() {
  const min = CFG.watch_phone_min === undefined ? 5 : Number(CFG.watch_phone_min);
  if (!CFG.reminders_ssh || !(min > 0)) return;
  setInterval(() => vigilarCelular().catch((e) => log('vigilancia error:', e.message)), min * 60000);
  log('vigilando el bot del celular cada', min, 'min');
}

async function handleMessage(text, attach = '') {
  if (!attach && await recordatorioCelular(text)) return;
  if (await ocupado('Estoy ocupado con otro pedido. Usá /parar para cancelarlo.')) return;
  const typing = setInterval(() => api('sendChatAction', { chat_id: CFG.owner_id, action: 'typing' }).catch(() => {}), 4000);
  api('sendChatAction', { chat_id: CFG.owner_id, action: 'typing' }).catch(() => {});
  log('pedido:', text.length, 'caracteres');
  const t0 = Date.now();
  const { texto, err, status } = await runJob(text, 'run', attach);
  clearInterval(typing);
  const seg = Math.round((Date.now() - t0) / 1000);
  log('listo:', status || '-', seg + 's', 'salida', texto.length);
  if (status === 'cancelado') { await send('Cancelado.'); return; }
  if (status === 'tiempo') { await send(`Se pasó del tiempo límite (${CFG.timeout_sec} s) y lo corté.${texto ? '\n\nLo que alcanzó a responder:\n' + texto : ''}`); return; }
  if (texto) { state.cont = true; saveState(); await send(texto); return; }
  await send('OpenCode no devolvió respuesta.' + (err ? '\n\n' + err.slice(-1500) : ''));
}

// ---- limpieza de la carpeta de trabajo ----
const CLEAN_SKIP = new Set(['.bot']);
const inWork = (p) => { const r = path.resolve(p), w = path.resolve(CFG.workdir); return r.startsWith(w + path.sep); };

function walk(p, fn, depth = 0) { // no sigue enlaces ni uniones (junctions)
  let st;
  try { st = fs.lstatSync(p); } catch { return; }
  fn(st);
  if (st.isDirectory() && !st.isSymbolicLink() && depth < 25) {
    let names = [];
    try { names = fs.readdirSync(p); } catch {}
    for (const n of names) walk(path.join(p, n), fn, depth + 1);
  }
}

function cleanCandidates(days) {
  const limit = Date.now() - days * 864e5;
  const out = [];
  for (const n of fs.readdirSync(CFG.workdir)) {
    if (CLEAN_SKIP.has(n)) continue;
    const p = path.join(CFG.workdir, n);
    if (!inWork(p)) continue;
    let newest = 0, size = 0, dir = false;
    try { dir = fs.lstatSync(p).isDirectory(); } catch { continue; }
    walk(p, (st) => { newest = Math.max(newest, st.mtimeMs); if (st.isFile()) size += st.size; });
    if (newest < limit) out.push({ name: n, path: p, newest, size, dir });
  }
  return out.sort((a, b) => a.newest - b.newest);
}

const fmtSize = (b) => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const fmtAge = (ms) => Math.floor((Date.now() - ms) / 864e5) + ' días';

async function askClean(days) {
  if (await ocupado()) return;
  const c = cleanCandidates(days);
  if (!c.length) { await send(`No hay nada sin usar hace más de ${days} días en ${CFG.workdir}.`); return; }
  const total = c.reduce((s, x) => s + x.size, 0);
  const lista = c.slice(0, 15).map((x) => `• ${x.dir ? '📁' : '📄'} ${x.name} (${fmtSize(x.size)}, sin cambios hace ${fmtAge(x.newest)})`).join('\n');
  await api('sendMessage', { chat_id: CFG.owner_id,
    text: `Se borrarían ${c.length} elemento(s), ${fmtSize(total)}, sin modificar hace más de ${days} días:\n\n${lista}${c.length > 15 ? `\n… y ${c.length - 15} más` : ''}\n\nSolo se toca ${CFG.workdir}. ¿Los borro?`,
    reply_markup: { inline_keyboard: [[
      { text: 'Sí, borrar', callback_data: `lim:${days}:${nowSec()}` },
      { text: 'No', callback_data: 'no' }]] } });
}

// ---- elegir modelo con botones (la lista sale de la cuenta limitada, que es la que corre OpenCode) ----
let modelList = [];
const MODEL_RE = /^[\w.\-]+\/[\w.\-#:]+$/;

async function askModel() {
  if (await ocupado()) return;
  const { texto, status } = await runJob('', 'models');
  const lista = [...new Set(texto.split('\n').map((s) => s.trim()).filter((s) => MODEL_RE.test(s)))];
  if (!lista.length) { await send(`No pude obtener la lista de modelos${status === 'tiempo' ? ' (tardó demasiado)' : ''}.\nPodés escribir uno a mano: /modelo proveedor/nombre`); return; }
  modelList = lista.slice(0, 40);
  const ts = nowSec();
  const rows = modelList.map((m, i) => [{ text: (m === state.model ? '✅ ' : '') + m, callback_data: `mod:${i}:${ts}` }]);
  rows.push([{ text: 'Predeterminado de OpenCode', callback_data: `mod:-:${ts}` }]);
  await api('sendMessage', { chat_id: CFG.owner_id,
    text: `Modelo actual: ${state.model || '(predeterminado)'}\nElegí uno de los ${modelList.length} disponibles${lista.length > 40 ? ` (de ${lista.length}; para otro: /modelo proveedor/nombre)` : ''}:`,
    reply_markup: { inline_keyboard: rows } });
}

// ---- sesiones de OpenCode de la cuenta limitada (las que crea este bot); /sesiones las lista y permite borrarlas ----
// OpenCode corre como la cuenta limitada, así que sus sesiones viven en SU perfil (la cuenta del dueño no las ve):
// se listan y se borran con esa misma cuenta, vía inner.ps1 (modos "sessions" y "session-delete").
async function botSessions() {
  const { texto, err, status } = await runJob('', 'sessions');
  const l = parseSesiones(texto);
  return !l.length && (err || !status) ? null : l;        // sin sesiones y con error (o sin terminar) = no se pudo leer; no es lo mismo que "no hay"
}
// borra esas sesiones en una sola pasada y confirma volviendo a listar; devuelve cuántas dejaron de existir (null si no se pudo comprobar)
async function borrarSesiones(ids) {
  await runJob(ids.join('\n'), 'session-delete');
  const l = await botSessions();
  return l === null ? null : ids.filter((id) => !l.some((x) => x.id === id)).length;
}
async function askSessions() {
  if (await ocupado()) return;
  const l = await botSessions();
  if (l === null) { await send(NO_LEE_SESIONES); return; }
  if (!l.length) { await send('No hay sesiones guardadas del bot. No hay nada que borrar.'); return; }
  const ts = nowSec();
  const rows = l.slice(0, 20).map((x, i) => {
    const t = (x.title || '(sin título)').replace(/\s+/g, ' ').slice(0, 30);
    return [{ text: `🗑 ${i + 1}. ${t} · ${x.fecha}`, callback_data: `s1:${x.id}:${ts}` }];
  });
  rows.push([{ text: `Borrar todas (${l.length})`, callback_data: `sall:${ts}` }, { text: 'Cerrar', callback_data: 'no' }]);
  await api('sendMessage', { chat_id: CFG.owner_id,
    text: `Sesiones de OpenCode creadas por este bot: ${l.length}${l.length > 20 ? ' (se muestran las 20 más recientes)' : ''}.\n` +
      'Tocá una para borrarla (no se puede deshacer). No toca tus archivos ni tus sesiones de OpenCode de la cuenta principal.',
    reply_markup: { inline_keyboard: rows } });
}

// ---- botones: un manejador por tipo (el dato del botón decide cuál) ----
const LISTA_VENCIDA = (cmd) => `Esa lista venció. Mandá ${cmd} de nuevo.`;
const CONFIRMACION_VENCIDA = (cmd) => `Esa confirmación venció. Mandá ${cmd} de nuevo.`;

async function cbModelo(md) {
  if (vencido(md[2])) { await send(LISTA_VENCIDA('/modelo')); return; }
  if (md[1] === '-') { state.model = ''; saveState(); await send('Modelo: predeterminado de OpenCode.'); return; }
  const elegido = modelList[Number(md[1])];
  if (!elegido) { await send('Esa lista ya no es válida. Mandá /modelo de nuevo.'); return; }
  state.model = elegido; state.cont = false; saveState();
  await send(`Modelo: ${elegido}\nLa próxima respuesta empieza una sesión nueva.`);
}

async function cbSesionBorrar(m1) {
  if (vencido(m1[2])) { await send(LISTA_VENCIDA('/sesiones')); return; }
  if (await ocupado()) return;
  const l = await botSessions();
  if (l === null) { await send(NO_LEE_SESIONES); return; }
  // solo se borra si sigue siendo una sesión de la carpeta del bot
  if (!l.some((x) => x.id === m1[1])) { await send('Esa sesión ya no existe.'); await askSessions(); return; }
  const ok = (await borrarSesiones([m1[1]])) === 1;
  log('sesion', m1[1], ok ? 'borrada' : 'fallo');
  state.cont = false; saveState();
  await send(ok ? 'Sesión borrada.' : 'No pude borrar esa sesión.');
  await askSessions();
}

async function cbSesionesTodasPedir(ma) {
  if (vencido(ma[1])) { await send(LISTA_VENCIDA('/sesiones')); return; }
  const l = await botSessions();
  if (l === null) { await send(NO_LEE_SESIONES); return; }
  await api('sendMessage', { chat_id: CFG.owner_id, text: `¿Seguro que querés borrar las ${l.length} sesiones del bot? No se puede deshacer.`,
    reply_markup: { inline_keyboard: [[{ text: `Sí, borrar las ${l.length}`, callback_data: `ses:${ma[1]}` }, { text: 'No', callback_data: 'no' }]] } });
}

async function cbSesionesTodasBorrar(ms) {
  if (vencido(ms[1])) { await send(CONFIRMACION_VENCIDA('/sesiones')); return; }
  if (await ocupado()) return;
  const l = await botSessions();
  if (l === null) { await send(NO_LEE_SESIONES); return; }
  const ok = (await borrarSesiones(l.map((x) => x.id))) || 0, fail = l.length - ok;
  state.cont = false; saveState();
  log('sesiones:', ok, 'borradas', fail, 'fallos');
  await send(`Listo: borré ${ok} sesión(es).${fail ? `\nNo pude borrar ${fail}.` : ''}\nLa próxima respuesta empieza una sesión nueva.`);
}

async function cbLimpiar(mm) {
  if (vencido(mm[2])) { await send(CONFIRMACION_VENCIDA('/limpiar')); return; }
  if (await ocupado()) return;
  let ok = 0, fail = 0, freed = 0;
  for (const x of cleanCandidates(Number(mm[1]))) {
    if (!inWork(x.path)) { fail++; continue; }
    try { fs.rmSync(x.path, { recursive: true, force: true, maxRetries: 2 }); ok++; freed += x.size; }
    catch (e) { fail++; log('limpiar error:', x.name, e.message); }
  }
  log('limpiar:', ok, 'borrados', fail, 'fallos', fmtSize(freed));
  await send(`Listo: borré ${ok} elemento(s) y liberé ${fmtSize(freed)}.${fail ? `\nNo pude borrar ${fail} (quedaron en su lugar).` : ''}`);
}

const BOTONES = [
  [/^mod:(\d{1,2}|-):(\d+)$/, cbModelo],
  [/^s1:(ses_\w+):(\d+)$/, cbSesionBorrar],
  [/^sall:(\d+)$/, cbSesionesTodasPedir],
  [/^ses:(\d+)$/, cbSesionesTodasBorrar],
  [/^lim:(\d{1,4}):(\d+)$/, cbLimpiar],
];

async function handleCallback(cq) {
  if (!cq || !cq.from || cq.from.id !== CFG.owner_id) return;
  api('answerCallbackQuery', { callback_query_id: cq.id }).catch(() => {});
  const m = cq.message;
  if (m) api('editMessageReplyMarkup', { chat_id: m.chat.id, message_id: m.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  const d = String(cq.data || '');
  if (d === 'no') { await send('Cancelado, no borré nada.'); return; }
  for (const [re, fn] of BOTONES) {
    const hit = re.exec(d);
    if (hit) { await fn(hit); return; }
  }
}

// Cuotas de IA: las calcula PhoneBox y deja el resultado en este archivo (ruta de prueba: CUOTAS_FILE)
function leerCuotas() {
  const f = process.env.CUOTAS_FILE || path.join(process.env.LOCALAPPDATA || '', 'PhoneBox', 'claude-quota.json');
  try {
    return formatCuotas(JSON.parse(fs.readFileSync(f, 'utf8')), Date.now()) || 'PhoneBox no tiene cuotas cargadas todavía.';
  } catch (e) { return 'No pude leer las cuotas. ¿Está PhoneBox abierto y con el panel "AI quotas" activo?'; }
}

async function handle(msg) {
  if (!msg || !msg.from || msg.from.id !== CFG.owner_id) { log('ignorado: usuario', msg && msg.from && msg.from.id); return; }
  const fil = fileOf(msg);
  const text = (msg.text || msg.caption || '').trim();
  if (fil) { await handleFile(fil, text); return; }
  if (!text) return;
  if (text.startsWith('/')) {
    const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase();
    const arg = text.split(/\s+/).slice(1).join(' ');
    if (cmd === '/start' || cmd === '/ayuda' || cmd === '/help') {
      await send('Escribime un pedido y lo resuelvo con OpenCode en la PC.\n\n' +
        'Solo puedo escribir dentro de ' + CFG.workdir + '; fuera de ahí solo leo.\n\n' +
        '/nuevo - empezar una sesión nueva\n/parar - cancelar lo que esté haciendo\n' +
        '/limpiar [días] - borrar de mi carpeta lo que no se usa hace X días (pide confirmación)\n' +
        '/sesiones - borrar las sesiones guardadas de OpenCode (pide confirmación)\n/estado - ver el estado\n/cuotas - cuánto llevás gastado de tu plan de IA\n/modelo - elegir el modelo de una lista (o /modelo proveedor/nombre)');
    } else if (cmd === '/limpiar') {
      const dias = arg ? Number(arg) : (CFG.clean_days || 30);
      if (!Number.isInteger(dias) || dias < 0 || dias > 3650) await send('Uso: /limpiar [días]. Ejemplo: /limpiar 30 borra lo que no se modificó hace más de 30 días.');
      else await askClean(dias);
    } else if (cmd === '/sesiones') {
      await askSessions();
    } else if (cmd === '/nuevo') {
      state.cont = false; saveState(); await send('Listo, la próxima respuesta empieza una sesión nueva.');
    } else if (cmd === '/parar') {
      if (job) { fs.writeFileSync(job.stopFile, '1'); await send('Cancelando…'); } else await send('No hay nada en curso.');
    } else if (cmd === '/estado') {
      await send(`PC encendida.\nOcupado: ${job ? 'sí' : 'no'}\nSesión: ${state.cont ? 'continúa la anterior' : 'nueva en el próximo mensaje'}\nModelo: ${state.model || '(el predeterminado de OpenCode)'}\nCarpeta: ${CFG.workdir}\nTiempo máximo: ${CFG.timeout_sec} s`);
    } else if (cmd === '/cuotas') {
      await send(leerCuotas());
    } else if (cmd === '/modelo') {
      if (!arg) await askModel();
      else if (arg === '-') { state.model = ''; saveState(); await send('Modelo: predeterminado de OpenCode.'); }
      else if (MODEL_RE.test(arg)) { state.model = arg; state.cont = false; saveState(); await send(`Modelo: ${arg}\nLa próxima respuesta empieza una sesión nueva.`); }
      else await send('Formato inválido. Ejemplo: /modelo opencode/big-pickle');
    } else await send('No entiendo ese comando. Usá /ayuda.');
    return;
  }
  await handleMessage(text);
}

// cola de pedidos/archivos: si llegan varios juntos se atienden en orden en vez de chocar
let cola = Promise.resolve(), pendientes = 0;
function enqueue(msg) {
  if (!msg) return;
  if (pendientes > 0 || job) send('En cola: lo atiendo apenas termine el anterior.').catch(() => {});
  pendientes++;
  cola = cola.then(() => handle(msg)).catch((e) => log('handle error:', e.message)).finally(() => { pendientes--; });
}

async function main() {
  // una sola instancia
  await new Promise((res, rej) => {
    const s = net.createServer().once('error', rej).listen(CFG.lock_port, '127.0.0.1', () => res());
    global.__lock = s;           // referencia viva: si se libera, se pierde el candado
  }).catch(() => { log('ya hay otra instancia, salgo'); process.exit(0); });

  if (process.argv.includes('--test')) {
    const i = process.argv.indexOf('--test');
    const r = await runJob(process.argv.slice(i + 1).join(' ') || 'Decime hola en una línea.');
    console.log(JSON.stringify(r, null, 2));
    process.exit(0);
  }

  log('bot iniciado');
  try {
    await api('setMyCommands', { commands: [
      { command: 'nuevo', description: 'Empezar una sesión nueva' },
      { command: 'parar', description: 'Cancelar lo que esté haciendo' },
      { command: 'limpiar', description: 'Borrar lo que no se usa hace X días' },
      { command: 'sesiones', description: 'Borrar las sesiones guardadas de OpenCode' },
      { command: 'estado', description: 'Estado del bot' },
      { command: 'cuotas', description: 'Cuota de uso de la IA' },
      { command: 'modelo', description: 'Ver o cambiar el modelo' },
      { command: 'ayuda', description: 'Ayuda' }] });
  } catch (e) { log('setMyCommands error:', e.message); }
  iniciarVigilancia();
  send('PC encendida. Escribime un pedido para OpenCode.').catch(() => {});

  let offset = 0;
  for (;;) {
    try {
      const ups = await api('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] });
      for (const u of ups) {
        offset = u.update_id + 1;
        if (u.callback_query) handleCallback(u.callback_query).catch((e) => log('callback error:', e.message));
        else if (u.message && /^\//.test((u.message.text || '').trim())) handle(u.message).catch((e) => log('handle error:', e.message)); // comandos: al instante (/parar no puede esperar)
        else enqueue(u.message);   // pedidos y archivos: uno después del otro
      }
    } catch (e) {
      log('poll error:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}
main();


