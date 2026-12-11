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

// Uso de OpenCode. inner.ps1 (modo "stats") corre "opencode stats --json" tres veces y separa cada salida con una línea @@hoy / @@7d / @@total.
function parseStats(texto) {
  const r = {}; let hay = false;
  for (const parte of String(texto || '').split(/^@@/m).slice(1)) {
    const nl = parte.indexOf('\n'), clave = parte.slice(0, nl < 0 ? undefined : nl).trim(), cuerpo = nl < 0 ? '' : parte.slice(nl);
    const i = cuerpo.indexOf('{'), j = cuerpo.lastIndexOf('}');
    try { r[clave] = JSON.parse(cuerpo.slice(i, j + 1)); hay = true; } catch { r[clave] = null; }
  }
  return hay ? r : null;
}

// Texto de /cuotas a partir de parseStats. OpenCode no publica un límite para los modelos gratuitos: se muestra el uso, no "lo que queda".
function formatStats(s) {
  if (!s) return null;
  const n = (x) => (x >= 1e6 ? (x / 1e6).toFixed(1) + ' M' : x >= 1e3 ? (x / 1e3).toFixed(1) + 'k' : String(Math.round(x)));
  const tok = (t) => t.input + t.output + t.reasoning;
  const costo = (c) => '$' + (c < 1 ? c.toFixed(3) : c.toFixed(2));
  const linea = (etq, d) => d ? etq + ': ' + d.prompts + (d.prompts === 1 ? ' pedido' : ' pedidos') + ' · ' + n(tok(d.tokens)) + ' tokens (' + n(d.tokens.input) + ' entrada, ' + n(d.tokens.output + d.tokens.reasoning) + ' salida) · ' + costo(d.cost) : etq + ': sin datos';
  const l = ['Uso de OpenCode (cuenta del bot)', '', linea('Hoy', s.hoy), linea('Últimos 7 días', s['7d']), linea('Total', s.total)];
  const modelos = ((s['7d'] && s['7d'].models) || []).filter((m) => m.steps).sort((a, b) => tok(b.tokens) - tok(a.tokens)).slice(0, 5);
  if (modelos.length) {
    l.push('', 'Modelos (7 días):');
    for (const m of modelos) l.push('• ' + m.model.providerID + '/' + m.model.id + ': ' + n(tok(m.tokens)) + ' tokens, ' + m.steps + ' pasos' + (m.cost ? ' · ' + costo(m.cost) : ''));
  }
  l.push('', 'Ojo: OpenCode no informa un límite de cuota (los modelos gratuitos no lo tienen): acá se ve cuánto usaste, no cuánto te queda.');
  return l.join('\n');
}

// Línea con la fecha y la hora locales que se antepone a cada pedido: OpenCode le da al modelo solo la fecha, sin la hora,
// y sin esto puede decir "hoy a las 13:00" cuando ya son las 17:00.
function lineaHora(d) {
  const p2 = (n) => String(n).padStart(2, '0');
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  return '[Ahora: ' + dias[d.getDay()] + ' ' + p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ' (hora local)]';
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

module.exports = { limpio, parseSesiones, parseStats, formatStats, lineaHora, estadoCelular, vigilancia };
