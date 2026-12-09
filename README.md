# Phone Homelab

🇬🇧 [English summary](README.en.md)

**Un celular Android viejo convertido en mini servidor, panel de escritorio y control remoto de tu PC, desde Telegram.**

Sirve cualquier celular Android que ya no uses (sin root). El proyecto se desarrolló y probó con un Samsung Galaxy J6+ (2018, Android 10, 3 GB de RAM),
pero nada depende de ese modelo.

El celular queda enchufado en el escritorio y cumple tres funciones a la vez:

1. **Mini servidor** ([Termux](https://termux.dev)): corre un bot de Telegram 24/7, con SSH y arranque automático.
2. **Panel de escritorio** ([PhoneBox](https://github.com/ersinkoc/phonebox)): reloj, clima, música, estado de la PC y sesiones de IA.
3. **Control remoto de la PC desde Telegram**: prender (Wake-on-LAN), apagar, suspender, liberar RAM y, con la PC encendida,
   **trabajar con un agente de código ([OpenCode](https://opencode.ai)) encerrado en una cuenta limitada de Windows**.

> Todo está documentado para poder repetirlo con otro celular en una tarde.

## Arquitectura

```mermaid
flowchart LR
  TG[Telegram] <--> B1["Bot 1 (Python)<br/>Termux en el celular"]
  TG <--> B2["Bot 2 (Node)<br/>en la PC"]
  B1 -- "Wake-on-LAN (UDP)" --> PC[(PC Windows)]
  B1 -- "HTTPS webhook<br/>certificado fijado por huella" --> PB["Agente PhoneBox<br/>(PC)"]
  PB -- "reglas → atajos" --> ACC["apagar · suspender · cancelar · RAM · audio"]
  PB <-- "USB / Wi-Fi" --> PANEL["Panel PhoneBox<br/>(app en el celular)"]
  B2 -- "opencode run" --> LIM["Cuenta Windows limitada<br/>escribe solo en su carpeta de trabajo"]
```

| Pieza | Dónde corre | Qué hace |
|---|---|---|
| `phone/bot.py` | celular (Termux) | `/estado /pc /prender /apagar /suspender /cancelar /ram /recordar /recordatorios /olvidar`, alertas de disco/RAM/batería, aviso cuando la PC cambia de estado, recordatorios (`/recordar 17:30 llamar`, o en lenguaje normal: *"recordame el 11/12 a las 10 am inscripciones de finales"*; con aviso previo: *"… y avisame 30 min antes"*; con dos horas en la misma frase crea dos recordatorios (*"el 11/12 a las 15:30 y repetí a las 16:00 …"*); el texto de los pendientes queda en `recordatorios.log` y se borra cuando terminan; sin modelo de IA, sin gastar tokens; `/recordatorios` lista con un botón para borrar cada uno) |
| `phone/run.sh`, `start-services.sh` | celular | vigilante que mantiene `sshd` y el bot vivos; arranque con Termux:Boot |
| `server-linux/`, `server-windows/` | PC vieja (Linux o Windows) | alternativa al celular, sin instalar otro sistema: `install.sh` (systemd) o `install.ps1` (tarea programada). El bot está probado en ambos; **el arranque automático no** (ver [sección 6](docs/INSTALACION.md)) |
| `phonebox/` | PC (agente PhoneBox) | atajos y reglas que reciben las órdenes del bot por webhook |
| `pc/bot.js`, `pc/office.js`, `pc/util.js` | PC | segundo bot: manda pedidos a OpenCode (y avisa por Telegram si el bot del celular se cae); `/nuevo /parar /estado /cuotas /modelo /limpiar /sesiones` (`/cuotas` muestra cuánto usó OpenCode con la cuenta del bot: pedidos, tokens y costo de hoy, 7 días y total, más los modelos usados; no hay un límite de cuota que mostrar con los modelos gratuitos) (`/sesiones` lista las sesiones del bot y deja borrar una o todas) (`/modelo` ofrece los modelos disponibles como botones; también acepta imágenes (con un modelo que las vea) y casi cualquier archivo (Word/Excel/PowerPoint y PDF se convierten a texto, sin IA); los guarda en `imagenes/` y `archivos/` (el texto extraído de PDF y Office va aparte, en `archivos/texto/`); **un archivo nunca llama a la IA**: solo se guarda, y se consulta después con un mensaje aparte) |
| `pc/run-as-bot.ps1`, `inner.ps1` | PC | lanzan OpenCode con la cuenta limitada, con tiempo máximo y cancelación |
| `pc/setup-limited-account.ps1` | PC (admin) | crea la cuenta y los permisos NTFS |
| `pc/setup-ram-task.ps1` | PC (admin) | tarea elevada que libera RAM con RAMMap (vacía la memoria de trabajo y la lista *standby*) |
| `pc/toggle-audio.ps1` | PC | alterna auriculares ↔ parlantes (botón del panel) |

## Capturas

![Panel en el celular: recorrido por las páginas](docs/img/panel-demo.gif)

| Inicio | Sistema |
|---|---|
| ![Inicio](docs/img/panel-inicio.png) | ![Sistema](docs/img/panel-sistema.png) |
| **Atajos** (incluye el botón auriculares/parlantes) | **Música y volumen** |
| ![Atajos](docs/img/panel-atajos.png) | ![Música y volumen](docs/img/panel-musica-volumen.png) |

_En las capturas se tapó el nombre del equipo, la ciudad y la canción en reproducción._

### Telegram

<table>
<tr><th>Bot del celular (<code>/estado</code>, <code>/prender</code>, <code>/ram</code>)</th><th>Bot de la PC (OpenCode)</th></tr>
<tr>
<td valign="top"><img src="docs/img/telegram-servidor.png" alt="Bot del celular (/estado, /prender, /ram)"></td>
<td valign="top"><img src="docs/img/telegram-opencode.png" alt="Bot de la PC (OpenCode)"></td>
</tr>
</table>

_Los chats se recortaron para mostrar solo los mensajes._

## Qué muestra este proyecto

- **Seguridad por diseño:** al agente de IA se lo trata como no confiable, y el aislamiento lo impone **Windows (permisos NTFS)** y no el propio agente.
  Ver [docs/SEGURIDAD.md](docs/SEGURIDAD.md).
- **Webhook con certificado fijado (pinning)** entre el celular y la PC dentro de la red local.
- **Sin root, sin servidor en la nube y sin gasto de tokens de IA** en el bot del celular.
- **Depuración documentada:** [docs/PROBLEMAS-Y-SOLUCIONES.md](docs/PROBLEMAS-Y-SOLUCIONES.md) recoge los errores reales con su causa
  (ACL con `SYNCHRONIZE`, variables de entorno heredadas, comillas en la línea de comandos de Windows, etc.).

## Cómo reproducirlo

Guía paso a paso en [docs/INSTALACION.md](docs/INSTALACION.md). Si lo instalás con un asistente de IA (Claude Code, Codex, OpenCode…), pedile que lea primero [AGENTS.md](AGENTS.md): trae el orden, qué preguntar y las reglas de seguridad. Resumen:

1. Celular: depuración USB → Termux + Termux:Boot + Termux:API → SSH → *debloat* opcional.
2. PC: instalar PhoneBox e importar los atajos y reglas de `phonebox/`.
3. Crear el bot en @BotFather, copiar `phone/` al celular y completar `config.json`.
4. Bot de la PC: crear un segundo bot, ejecutar `setup-limited-account.ps1` y arrancar `pc/bot.js`.

## Estado y límites

- Probado en **Windows 11 Pro**, PowerShell 7, Node 24 y Android 10 (Termux 0.118.3).
- `setup-limited-account.ps1` se probó de principio a fin con una cuenta descartable (se creó, se verificó con 10 pruebas de lectura/escritura permitida y bloqueada, y se borró todo). El resto de los pasos se ejecutaron y verificaron uno por uno.
- Los modelos gratuitos de OpenCode cambian y tienen límites; lo que se les envía sale de tu PC hacia un tercero.
- El agente de código **puede leer** lo que haya en los discos permitidos y tiene internet: no dejes secretos ahí.
- Wake-on-LAN depende de la BIOS, de la placa de red y de Windows; no hay una única receta (ver la guía de problemas).
- Es un proyecto personal: **usalo bajo tu propio riesgo**. Los comandos de apagado, borrado y permisos actúan sobre tu PC real.

## Créditos y marcas

Este repositorio **no incluye** el código de otros proyectos; solo la integración y los scripts propios. No está afiliado a ninguno de ellos.
[PhoneBox](https://github.com/ersinkoc/phonebox) · [OpenCode](https://opencode.ai) · [Termux](https://termux.dev) ·
[RAMMap (Sysinternals)](https://learn.microsoft.com/sysinternals/downloads/rammap) · Telegram Bot API.

Nota: `pc/setup-ram-task.ps1` acepta automáticamente los términos de licencia de Sysinternals (`-accepteula`); leelos antes de usarlo.

## Licencia

MIT. Ver [LICENSE](LICENSE).

## Tests

Hay pruebas automáticas (parser de recordatorios, paquete Wake-on-LAN, reintentos si falla la red, nombres de archivo seguros, JSON de ejemplo y búsqueda de tokens filtrados). Corren en cada push con GitHub Actions.

```
python -m unittest discover -s tests -v   # bot del celular + scripts (Linux, Termux y Windows)
node --test tests/pc.test.js tests/pc-bot.test.js   # bot de la PC
```
