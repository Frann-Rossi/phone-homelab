'use strict';
// Pruebas del bot de la PC. Se ejecutan con: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { limpio, parseSesiones, parseStats, formatStats, lineaHora, estadoCelular, vigilancia } = require('../pc/util.js');

test('parseStats/formatStats: hoy, 7 días, total y modelos; sin datos da null', () => {
  const t0 = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
  const mk = (prompts, input, output, cost, models = []) => ({ prompts, steps: 1, tokens: { input, output, reasoning: 0, cache: { read: 5, write: 0 } }, cost, models });
  const salida = '@@hoy\n' + JSON.stringify(mk(0, 0, 0, 0)) + '\n@@7d\n' + JSON.stringify(mk(12, 15266, 1117, 0, [
    { model: { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' }, steps: 5, tokens: { input: 15266, output: 492, reasoning: 625, cache: { read: 0, write: 0 } }, cost: 0 },
    { model: { id: 'vacio', providerID: 'opencode' }, steps: 0, tokens: t0, cost: 0 }])) + '\n@@total\n' + JSON.stringify(mk(64, 548334, 28979, 0.018253));
  const txt = formatStats(parseStats('aviso suelto\n' + salida));
  assert.match(txt, /Hoy: 0 pedidos · 0 tokens/);
  assert.match(txt, /Últimos 7 días: 12 pedidos · 16\.4k tokens \(15\.3k entrada, 1\.1k salida\) · \$0\.000/);
  assert.match(txt, /Total: 64 pedidos · 577\.3k tokens .* · \$0\.018/);
  assert.match(txt, /• opencode\/deepseek-v4\.1-flash-free: 16\.4k tokens, 5 pasos/);
  assert.ok(!/vacio/.test(txt), 'no lista modelos sin uso');
  assert.match(txt, /no informa un límite de cuota/);
  assert.strictEqual(parseStats(''), null);
  assert.strictEqual(parseStats('sin marcas'), null);
  assert.strictEqual(formatStats(null), null);
  assert.match(formatStats(parseStats('@@hoy\nbasura\n@@7d\n' + JSON.stringify(mk(1, 10, 5, 0)))), /Hoy: sin datos/);   // una parte rota no tira abajo el resto
});

test('limpio: quita espacios, acentos y símbolos', () => {
  assert.strictEqual(limpio('Libro de Diciembre áé (1)'), 'Libro_de_Diciembre_ae_1');
});

test('limpio: un nombre que empieza con guion ya no parece un parámetro', () => {
  assert.ok(!limpio('-Algo raro').startsWith('-'));
});

test('limpio: no deja barras ni puntos al borde (no se puede escapar de la carpeta)', () => {
  const r = limpio('../../Windows/system32');
  assert.ok(!r.includes('/') && !r.includes('\\') && !r.startsWith('.'));
});

test('limpio: nombre vacío o solo símbolos queda vacío', () => {
  assert.strictEqual(limpio('***'), '');
});

test('los JSON de ejemplo son válidos', () => {
  for (const f of ['pc/config.example.json', 'phone/config.example.json', 'server-linux/config.example.json', 'server-windows/config.example.json', 'phonebox/atajos-y-reglas.example.json']) {
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f);
  }
});

test('ningún archivo trackeado parece contener un token de Telegram', () => {
  const re = /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/;
  const root = path.join(__dirname, '..');
  const revisar = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) revisar(p);
      else if (/\.(md|js|py|json|ps1|sh|yml|txt)$/.test(e.name)) assert.ok(!re.test(fs.readFileSync(p, 'utf8')), 'posible token en ' + p);
    }
  };
  revisar(root);
});

test('parseSesiones: lee id, título y fecha corta; ignora lo que no es una sesión', () => {
  const salida = 'ses_da83e3332ffeff9p4R\tRecordatorio inscripción de finales\t8/12/2026, 8:14:08 p.m.\r\n' +
    'ruido que no es una sesión\r\n' +
    'ses_da8bcb257ffe072Jms\tSuma de montos\t8/12/2026, 5:09:15 p.m.\r\n';
  assert.deepStrictEqual(parseSesiones(salida), [
    { id: 'ses_da83e3332ffeff9p4R', title: 'Recordatorio inscripción de finales', fecha: '8/12 8:14 p.m.' },
    { id: 'ses_da8bcb257ffe072Jms', title: 'Suma de montos', fecha: '8/12 5:09 p.m.' }]);
});

test('parseSesiones: salida vacía o con basura da lista vacía', () => {
  assert.deepStrictEqual(parseSesiones(''), []);
  assert.deepStrictEqual(parseSesiones('Error: algo\n'), []);
});

test('pdfText: extrae el texto de un PDF; sin herramienta o con archivo roto da vacío', (t) => {
  const { pdfText } = require('../pc/office.js');
  const cp = require('child_process');
  try { cp.execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch (e) { if (e.code === 'ENOENT') return t.skip('no hay pdftotext'); }
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pdf-'));
  try {
    const pdf = require('./pdf-minimo.js')('Hola PDF');
    const ok = path.join(dir, 'a.pdf'), roto = path.join(dir, 'b.pdf');
    fs.writeFileSync(ok, pdf); fs.writeFileSync(roto, 'no soy un pdf');
    assert.match(pdfText(ok), /Hola PDF/);
    assert.strictEqual(pdfText(roto), '');
    assert.strictEqual(pdfText(ok, 'no-existe-pdftotext'), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('estadoCelular: latido reciente = bien; viejo, sin SSH o sin red = caída con el motivo', () => {
  assert.deepStrictEqual(estadoCelular('12\n', ''), { ok: true });
  assert.deepStrictEqual(estadoCelular('180', ''), { ok: true });                       // justo en el límite
  assert.match(estadoCelular('500', '').motivo, /no da señales hace 8 min/);
  assert.match(estadoCelular('', 'ssh: connect to host 192.168.0.143 port 8022: Connection refused').motivo, /Android cerró Termux/);
  assert.match(estadoCelular('', 'ssh: connect to host x port 8022: Connection timed out').motivo, /No llego al celular/);
  assert.match(estadoCelular('', '').motivo, /No llego al celular/);                    // timeout: sin salida ni error
  assert.match(estadoCelular('', 'Permission denied (publickey).').motivo, /No pude comprobar/);
  assert.deepStrictEqual(estadoCelular('NOFILE', ''), { ok: true, sinDato: true });      // bot viejo sin latido: no se alarma
  assert.strictEqual(estadoCelular('100', '', 60).ok, false);                            // límite configurable
});

test('vigilancia: avisa a la 2.ª falla seguida, una sola vez, y avisa cuando vuelve', () => {
  const mal = { ok: false, motivo: 'x' }, bien = { ok: true };
  let e = { fallas: 0, avisado: false }, avisos = [];
  for (const r of [mal, bien, mal, mal, mal, mal, bien, bien, mal]) { const s = vigilancia(e, r); e = s.estado; avisos.push(s.aviso); }
  // mal(1) bien(reinicia) mal(1) mal(2: AVISA) mal mal bien(VUELVE) bien mal(1)
  assert.deepStrictEqual(avisos, [null, null, null, 'caida', null, null, 'vuelta', null, null]);
});

test('lineaHora: día de la semana, fecha y hora locales con ceros', () => {
  assert.strictEqual(lineaHora(new Date(2026, 11, 10, 17, 2)), '[Ahora: jueves 10/12/2026 17:02 (hora local)]');
  assert.strictEqual(lineaHora(new Date(2027, 0, 3, 9, 5)), '[Ahora: domingo 03/01/2027 09:05 (hora local)]');
});
