'use strict';
// Extrae el texto de documentos Office (.docx .xlsx .pptx) para que un modelo de lenguaje pueda leerlos.
// Un .docx/.xlsx/.pptx es un ZIP de XML: se descomprime con tar.exe (viene con Windows 10/11) y se quita el marcado.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const decode = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');
const strip = (s) => decode(s.replace(/<[^>]+>/g, ''));
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const num = (f) => Number((/(\d+)\.xml$/.exec(f) || [0, 0])[1]);

function docx(dir) {
  const x = read(path.join(dir, 'word', 'document.xml'));
  return strip(x.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n'));
}

function pptx(dir) {
  const d = path.join(dir, 'ppt', 'slides');
  if (!fs.existsSync(d)) return '';
  return fs.readdirSync(d).filter((f) => /^slide\d+\.xml$/.test(f)).sort((a, b) => num(a) - num(b))
    .map((f) => `--- Diapositiva ${num(f)} ---\n` + strip(read(path.join(d, f)).replace(/<\/a:p>/g, '\n'))).join('\n');
}

function xlsx(dir) {
  const ss = [...read(path.join(dir, 'xl', 'sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => strip(m[1]));
  const d = path.join(dir, 'xl', 'worksheets');
  if (!fs.existsSync(d)) return '';
  return fs.readdirSync(d).filter((f) => /^sheet\d+\.xml$/.test(f)).sort((a, b) => num(a) - num(b)).map((f) => {
    const filas = [...read(path.join(d, f)).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) =>
      [...r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
        const cuerpo = c[2] || '', tipo = (/\bt="(\w+)"/.exec(c[1]) || [])[1];
        const v = (/<v>([\s\S]*?)<\/v>/.exec(cuerpo) || [])[1];
        if (tipo === 's') return ss[Number(v)] ?? '';
        if (tipo === 'inlineStr') return strip(cuerpo);
        return v === undefined ? '' : decode(v);
      }).join('\t'));
    return `--- Hoja ${num(f)} ---\n` + filas.join('\n');
  }).join('\n');
}

// Devuelve el texto extraído, o '' si no se pudo (formato viejo .doc/.xls/.ppt, archivo dañado, etc.)
function officeText(file, tmpBase) {
  const ext = path.extname(file).toLowerCase();
  const fn = { '.docx': docx, '.xlsx': xlsx, '.pptx': pptx }[ext];
  if (!fn) return '';
  const tmp = fs.mkdtempSync(path.join(tmpBase, 'of-'));
  try {
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');   // el de Windows (no el de Git, que no lee rutas C:\)
    cp.execFileSync(tar, ['-xf', file, '-C', tmp], { windowsHide: true, timeout: 30000, stdio: 'ignore' });
    return fn(tmp).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 200000);
  } catch { return ''; }
  finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
}

// Texto de un PDF con pdftotext (poppler/xpdf; viene con Git for Windows). Devuelve '' si no hay herramienta,
// el PDF está dañado o es un escaneo (imágenes sin texto).
function pdfText(file, exe) {
  try {
    const t = cp.execFileSync(exe || 'pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'],
      { windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 50e6 }).toString('utf8');
    return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 200000);
  } catch { return ''; }
}

module.exports = { officeText, pdfText };
