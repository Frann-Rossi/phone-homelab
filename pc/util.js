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

// Vigilancia del bot del celular. El celular anota la hora de su último latido en un archivo; la PC le pregunta por SSH
// "cuántos segundos pasaron desde ese latido" (con el reloj del propio celular, así no importa la hora de la PC).
// out = lo que imprimió el comando remoto; err = lo que dijo ssh si falló. Devuelve { ok, motivo, sinDato }.
function estadoCelular(out, err, staleSec = 180) {
  out = String(out || '').trim(); err = String(err || '').trim();
  if (out === 'NOFILE') return { ok: true, sinDato: true };                       // bot sin latido (versión vieja): no se puede juzgar
  if (/^\d+$/.test(out)) {
    const seg = Number(out);
    if (seg <= staleSec) return { ok: true };
    return { ok: false, motivo: 'El bot del celular no da señales hace ' + Math.round(seg / 60) + ' min (Termux sigue abierto, pero el bot se detuvo).' };
  }
  if (/connection refused/i.test(err)) return { ok: false, motivo: 'El celular responde, pero el SSH de Termux está caído: Android cerró Termux. Abrí Termux en el celular y se levanta solo.' };
  if (/timed out|no route to host|network is unreachable|could not resolve|ETIMEDOUT/i.test(err) || err === '') return { ok: false, motivo: 'No llego al celular (¿apagado, sin Wi-Fi o con otra IP?).' };
  return { ok: false, motivo: 'No pude comprobar el celular: ' + err.slice(0, 150) };
}

// Decide cuándo avisar: recién a la 2.ª falla seguida (una sola puede ser la PC recién despertada) y una sola vez,
// y cuando vuelve a estar bien, avisa que volvió. prev = { fallas, avisado }.
function vigilancia(prev, r) {
  if (r.ok) return { estado: { fallas: 0, avisado: false }, aviso: prev.avisado ? 'vuelta' : null };
  const fallas = prev.fallas + 1;
  const avisar = fallas >= 2 && !prev.avisado;
  return { estado: { fallas, avisado: prev.avisado || avisar }, aviso: avisar ? 'caida' : null };
}

module.exports = { limpio, parseSesiones, formatCuotas, estadoCelular, vigilancia };
