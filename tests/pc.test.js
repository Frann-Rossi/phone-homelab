'use strict';
// Pruebas del bot de la PC. Se ejecutan con: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { limpio, parseSesiones, formatCuotas, soloGuardar } = require('../pc/util.js');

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

test('soloGuardar: textos que solo piden guardar no llaman al modelo; una pregunta sí', () => {
  for (const t of ['', undefined, 'guardá esto', 'Guardalo', 'solo guardar', 'guarda este pdf', 'para que lo tengas']) assert.strictEqual(soloGuardar(t), true, String(t));
  for (const t of ['resumime este pdf', '¿qué dice sobre el plazo?', 'guardá esto y haceme un resumen largo con los puntos principales']) assert.strictEqual(soloGuardar(t), false, t);
});

test('pdfText: extrae el texto de un PDF; sin herramienta o con archivo roto da vacío', (t) => {
  const { pdfText } = require('../pc/office.js');
  const cp = require('child_process');
  try { cp.execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch (e) { if (e.code === 'ENOENT') return t.skip('no hay pdftotext'); }
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pdf-'));
  try {
    const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
      null, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
    const stream = 'BT /F1 12 Tf 10 50 Td (Hola PDF) Tj ET';
    objs[3] = `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`;
    let pdf = '%PDF-1.4\n'; const off = [];
    objs.forEach((o, i) => { off.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
      `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
    const ok = path.join(dir, 'a.pdf'), roto = path.join(dir, 'b.pdf');
    fs.writeFileSync(ok, pdf); fs.writeFileSync(roto, 'no soy un pdf');
    assert.match(pdfText(ok), /Hola PDF/);
    assert.strictEqual(pdfText(roto), '');
    assert.strictEqual(pdfText(ok, 'no-existe-pdftotext'), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
