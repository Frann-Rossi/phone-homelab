# AGENTS.md — guía para asistentes de IA

Este archivo es para que una IA (Claude Code, Codex, OpenCode, Cursor, etc.) ayude a una persona a **instalar y adaptar este proyecto**.
La fuente de verdad son los documentos de `docs/`; acá está el orden, lo que hay que preguntar y las reglas de seguridad. No los dupliques ni los contradigas.

## Qué es
Un celular Android viejo (Termux) hecho servidor: bot de Telegram que prende/apaga/suspende una PC con Windows (Wake-on-LAN + webhook de PhoneBox),
más un segundo bot en la PC que maneja OpenCode con una **cuenta de Windows limitada**. Los bots, mensajes y documentos están en español.

| Carpeta | Contenido |
|---|---|
| `phone/` | bot del celular (`bot.py`, Python sin dependencias externas), `run.sh` (vigilante), `start-services.sh` (Termux:Boot) |
| `server-linux/`, `server-windows/` | alternativa: usar una **PC vieja (Linux o Windows)** como servidor en vez del celular (`install.sh` con systemd / `install.ps1` con tarea programada). El bot está probado en ambos; **el arranque automático no está probado en hardware real** |
| `pc/` | bot de la PC (`bot.js`, `office.js`, `util.js`), scripts de PowerShell (cuenta limitada, tareas) |
| `phonebox/` | atajos y reglas de ejemplo para PhoneBox |
| `docs/` | `INSTALACION.md` (pasos), `SEGURIDAD.md`, `PROBLEMAS-Y-SOLUCIONES.md` |
| `tests/` | pruebas automáticas |

## Antes de empezar: preguntale a la persona
No inventes ni supongas estos datos:
0. **Primera pregunta, siempre:** ¿qué equipo va a ser el servidor que queda encendido?
   - **a) Un celular Android** → seguí las preguntas 1 a 5 y las secciones 1 a 5 de `docs/INSTALACION.md`.
   - **b) Una PC vieja con Windows** → sección 6.1 (`server-windows/install.ps1`).
   - **c) Una PC vieja con Linux** → sección 6.2 (`server-linux/install.sh`).

   Si elige una PC, **no le propongas instalar otro sistema operativo**: se usa el que ya tenga. Si no sabe cuál tiene, comprobalo vos con un comando (por ejemplo `uname` o `ver`) o preguntale. Avisale que el arranque automático de esa opción no está probado en hardware real. Recordale que necesita **cable de red** para Wake-on-LAN.
1. ¿Qué celular y qué versión de Android? ¿Ya tiene Termux instalado? ¿Es root o no? (esta guía es sin root)
2. ¿IP local y dirección MAC de la PC? (la IP debería ser fija o reservada en el router)
3. ¿Quiere solo el bot del celular, o también el bot de la PC con OpenCode (opcional, sección 5)?
4. ¿Qué sistema usa la PC? (probado en Windows 11; con arranque doble hay que dejar Windows como entrada por defecto)
5. Su ID numérico de Telegram (se obtiene escribiéndole al bot).

## Orden de trabajo
Seguí `docs/INSTALACION.md` en este orden, y verificá cada paso antes de pasar al siguiente:
1. Celular: depuración USB, Termux + Termux:Boot + Termux:API, SSH, arranque automático (`phone/start-services.sh`).
2. PC: PhoneBox, modo LAN, atajos/reglas, token de webhook y **huella SHA-256 del certificado** (sin dos puntos y en minúsculas).
3. Bot del celular: `config.json` desde `phone/config.example.json`; secretos en archivos `token` y `webhook_token`.
4. Wake-on-LAN: BIOS + placa de red. Es lo más impredecible; ver `docs/PROBLEMAS-Y-SOLUCIONES.md`.
5. (Opcional) RAM/audio, y bot de la PC con cuenta limitada.

## Reglas de seguridad (obligatorias)
- **Nunca pidas ni muestres un token, contraseña o clave en el chat.** Que la persona los guarde con `read -rs` (ver `INSTALACION.md`, sección 3) o copiándolos al portapapeles. Si uno aparece en la conversación, decile que lo revoque con `/revoke` en @BotFather.
- **No escribas secretos en archivos del repo.** `config.json`, `token`, `webhook_token`, `cred.xml`, `state.json` y `recordatorios.json` son locales y están en `.gitignore`.
- **Pedí confirmación explícita antes de:** crear cuentas de Windows, cambiar permisos (`icacls`, ACL), cambiar BIOS/firewall, desinstalar apps con `adb pm uninstall`, borrar archivos o ejecutar scripts como administrador. Mostrá qué hace el comando antes de correrlo.
- **No amplíes los permisos de la cuenta limitada** (`opencode-bot`): solo escribe en su carpeta de trabajo. No cambies `SEGURIDAD.md` para que "quede más cómodo".
- **No desactives la verificación de la huella del certificado** ni la comprobación del ID de dueño en los bots.
- **Un token de bot por programa:** dos programas con el mismo token se pisan (`getUpdates`).
- La lista de `docs/debloat-samsung-j6plus.txt` es de **un modelo concreto**: no la apliques a otro celular sin revisarla.

## Cosas que necesitan a una persona (no insistas, pedíselo)
Activar la depuración USB y aceptar la huella del PC en el celular; desactivar Play Protect; desbloquear el celular tras cada reinicio;
cambios en la BIOS; aprobar el aviso de administrador de Windows; crear el bot en @BotFather y escribirle `/start`.

## Cómo comprobar que quedó bien
- Tests: `python -m unittest discover -s tests -v` (Linux/Termux y Windows) y `node --test tests/pc.test.js tests/pc-bot.test.js` (el segundo ejecuta el bot real contra un Telegram simulado).
- Celular: `python bot.py --test` muestra el estado; `python bot.py --push bot_cancelar` prueba el webhook sin riesgo.
- Telegram: `/estado`, y `/recordar en 1m prueba` (no usa ningún modelo).
- Bot de la PC: `node bot.js --test "Decime hola"`. **Prueba de aislamiento:** pedirle que cree un archivo fuera de su carpeta; **tiene que fallar** con acceso denegado.

## Trampas conocidas (resumen; detalle en `docs/PROBLEMAS-Y-SOLUCIONES.md`)
- Archivos `.sh` con finales de línea CRLF fallan en Termux: `sed -i 's/\r$//' archivo`.
- `pgrep -f` puede encontrarse a sí mismo; y un `pkill -f` por SSH puede matar tu propia sesión.
- En Git Bash las rutas que empiezan con `/` se convierten (`MSYS_NO_PATHCONV=1`).
- Windows PowerShell 5.1: un `-` suelto como valor se toma como parámetro; `Start-Process` no entrecomilla argumentos con espacios.
- `Start-Process -Credential` necesita `-LoadUserProfile -UseNewEnvironment` y, en este caso, PowerShell 7.
- Los ids de atajos de PhoneBox van con guiones (`bot-apagar`), no con guion bajo.
- La hora de los logs del celular y la de la PC pueden diferir (UTC vs. local).

## Si vas a modificar código
- Los mensajes de los bots están en español y sin acentos en el bot del celular; mantené ese estilo.
- Probá lo que cambies con `tests/`; si agregás lógica pura, agregá una prueba.
- No subas `config.json` ni tokens. No agregues dependencias sin necesidad: el bot del celular usa solo la biblioteca estándar.
