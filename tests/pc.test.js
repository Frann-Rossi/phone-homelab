'use strict';
// Pruebas del bot de la PC. Se ejecutan con: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { limpio, parseSesiones, formatCuotas, estadoCelular, vigilancia } = require('../pc/util.js');

test('formatCuotas: porcentaje, barra y renovación; sin datos da null', () => {
  const ahora = Date.now();
  const t = formatCuotas({ name: 'Claude', plan: 'Team', updatedAt: ahora - 120000,
    limits: [{ label: '5-hour session', percent: 38, resetsAt: ahora + 90 * 60000 }, { label: 'Weekly', percent: 250 }] }, ahora);
  assert.match(t, /Claude · Team/);
  assert.match(t, /5-hour session: 38% usado\n████░░░░░░/);
  assert.match(t, /en 1 h 30 min/);
  assert.match(t, /Weekly: 100% usado/);      // se limita a 100
  assert.match(t, /hace 2 min/);
  assert.strictEqual(formatCuotas({ limits: [] }, ahora), null);
  assert.strictEqual(formatCuotas(null, ahora), null);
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
