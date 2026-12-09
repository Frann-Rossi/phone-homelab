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

// ¿El texto que acompaña a un archivo solo pide guardarlo? ("guardá esto", "solo guardalo", "para que lo tengas").
// En ese caso no se llama al modelo: no hay nada que preguntarle y sería gastar tokens.
function soloGuardar(texto) {
  const t = limpio(String(texto || '')).toLowerCase().replace(/_/g, ' ').trim();
  if (!t) return true;
  return t.length <= 45 && /^(solo |nomas |no hagas nada |por ahora )?(guard\w*|save|archiv\w*|te lo dejo|para que lo tengas|lo tengas)\b/.test(t);
}

// Texto de cuotas a partir del JSON que PhoneBox deja en claude-quota.json.
// `ahora` en ms; el reloj local de la PC decide cómo se muestran las horas.
function formatCuotas(q, ahora) {
  if (!q || !Array.isArray(q.limits) || !q.limits.length) return null;
  const p2 = (n) => String(n).padStart(2, '0');
  const cuando = (ms) => {
    const d = new Date(ms), faltan = Math.max(0, Math.round((ms - ahora) / 60000));
    const h = Math.floor(faltan / 60), m = faltan % 60;
    const en = h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : h ? `${h} h ${m} min` : `${m} min`;
    return `${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())} (en ${en})`;
  };
  const lineas = [`${q.name || 'IA'}${q.plan ? ' · ' + q.plan : ''}`];
  for (const l of q.limits) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(l.percent) || 0)));
    const llenos = Math.round(pct / 10);
    lineas.push(`\n${l.label}: ${pct}% usado\n${'█'.repeat(llenos)}${'░'.repeat(10 - llenos)}`);
    if (l.resetsAt) lineas.push(`Se renueva: ${cuando(l.resetsAt)}`);
  }
  if (q.updatedAt) {
    const min = Math.round((ahora - q.updatedAt) / 60000);
    lineas.push(`\nDato de hace ${min < 1 ? 'menos de 1' : min} min (lo actualiza PhoneBox).`);
  }
  return lineas.join('\n');
}

module.exports = { limpio, parseSesiones, formatCuotas, soloGuardar };
