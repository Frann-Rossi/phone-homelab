# Guía de instalación (reproducir en otro celular)

Pensada para Android sin root. Los comandos del celular se escriben en Termux (o por SSH una vez configurado). Reemplazá los valores `<…>`.

## 1. Celular

### 1.1 Preparación
1. Activar **Opciones de desarrollador → Depuración USB** y conectar por cable a la PC (`adb devices` debe listar el equipo).
2. Si `adb install` rechaza las apps, **desactivar Play Protect** a mano en el celular.
3. Instalar desde GitHub/F-Droid (no Play Store): **Termux**, **Termux:Boot** y **Termux:API** (mismas fuentes y misma firma).
   ```
   adb install termux.apk
   adb install termux-boot.apk
   adb install termux-api.apk
   ```
4. Abrir **Termux** y **Termux:Boot** al menos una vez.

### 1.2 Termux
```
pkg update && pkg upgrade -y
pkg install -y openssh python termux-api
echo "allow-external-apps = true" >> ~/.termux/termux.properties   # necesario para Termux:Boot
termux-reload-settings
passwd                       # o mejor: solo clave pública (ver abajo)
sshd                         # escucha en el puerto 8022
```
Acceso por clave (en la PC): `ssh-keygen -t ed25519`, copiar la pública a `~/.ssh/authorized_keys` del celular y agregar un alias en `~/.ssh/config`
(`Port 8022`, el usuario que muestre `whoami` en Termux).

### 1.3 Arranque automático
Copiar `phone/start-services.sh` a `~/.termux/boot/` y darle permisos de ejecución. Hace `termux-wake-lock`, levanta `sshd` y lanza `phone/run.sh`
(vigilante que reinicia el bot y `sshd` si se caen). **Solo corre después de desbloquear el celular tras un reinicio.**

**Si Android mata Termux** (pasa con poca RAM o con el ahorro de batería de Samsung), el bot y `sshd` se caen y el script anterior no vuelve a correr hasta el próximo reinicio.
Para que **abrir Termux** lo revive, agregá esto a `~/.bashrc` (solo actúa en sesiones interactivas y no duplica nada si ya está corriendo):

```sh
case $- in *i*) pgrep -f "j6bot/run.sh" >/dev/null 2>&1 || sh "$HOME/.termux/boot/start-services.sh" >/dev/null 2>&1 ;; esac
```

Además, sacá a Termux, Termux:Boot y Termux:API de la optimización de batería (en Samsung: *Cuidado del dispositivo → Batería → Límites de uso en segundo plano → Apps que nunca se suspenden*).

### 1.4 Optimización opcional (sin root)
`docs/debloat-samsung-j6plus.txt` es el ejemplo de lo que se quitó en un Samsung Galaxy J6+ (apps de Samsung/Google no esenciales). Para el usuario actual:
```
adb shell pm uninstall -k --user 0 <paquete>        # reversible: cmd package install-existing <paquete>
```
Revisá la lista: es específica de ese modelo y de esa versión de Android.

## 2. PC: PhoneBox
1. Instalar [PhoneBox](https://github.com/ersinkoc/phonebox) y dejar el agente iniciando con Windows.
2. Activar el **modo Wi-Fi/LAN** (puerto 8766, TLS autofirmado) para que el panel y el bot usen la red local.
3. Importar los atajos y reglas de `phonebox/atajos-y-reglas.example.json` en el `config.json` de PhoneBox **con el agente parado y con copia de seguridad**
   (la API de ajustes oculta secretos: no sirve para respaldar). Ajustar las rutas `C:\Users\<TU_USUARIO>`.
4. Crear el **token de webhook** de PhoneBox (se envía como `Authorization: Bearer`) y calcular la huella SHA-256 de su certificado:
   ```
   openssl s_client -connect <IP_PC>:8766 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256
   ```
   (guardar la huella **sin dos puntos y en minúsculas** en `pc_cert_sha256`).
5. En el widget `shortcuts` del panel, usar `options.ids` para mostrar solo los atajos que querés ver; los `bot-*` quedan ocultos pero activos.

> **Dos trampas del panel de atajos:**
> - Un atajo **nuevo** no aparece solo en el widget: si `options.ids` tiene una lista, solo se muestran los que están en ella (vacía = todos). Hay que tildarlo en el widget.
> - Si un atajo apunta a un archivo `.cmd`, PhoneBox muestra el icono genérico de ese tipo de archivo (una ventanita casi vacía) **encima** del emoji. Se arregla subiendo una imagen propia al atajo
>   (Ajustes → Shortcuts → *Custom icon*; PNG, WEBP o SVG). En `phonebox/icons/` hay dos SVG de ejemplo.

## 3. Bot de Telegram del celular
1. En **@BotFather**: `/newbot`. Copiar el token. Hablarle al bot una vez (`/start`) y obtener tu **ID numérico**.
2. Copiar `phone/bot.py` y `phone/run.sh` a `~/phonebot/`. Crear `~/phonebot/config.json` a partir de `phone/config.example.json`
   (ID del dueño, MAC e IP de la PC, huella del certificado).
3. Guardar los secretos con permisos restrictivos y **sin pegarlos en chats**:
   ```
   read -rs T; printf '%s' "$T" > ~/phonebot/token; chmod 600 ~/phonebot/token; unset T
   read -rs T; printf '%s' "$T" > ~/phonebot/webhook_token; chmod 600 ~/phonebot/webhook_token; unset T
   ```
4. Probar: `python ~/phonebot/bot.py --test` (muestra el estado) y `python ~/phonebot/bot.py --push bot_cancelar` (prueba el webhook sin riesgo).
5. Wake-on-LAN: en la BIOS habilitar el encendido por PCIe/LAN; en Windows, en la placa de red, "Reactivar en Magic Packet". Ver `PROBLEMAS-Y-SOLUCIONES.md`.

## 4. RAM y audio (opcional)
- `pc/setup-ram-task.ps1` (administrador) crea la tarea `PhoneBox-LimpiarRAM`.
- `pc/toggle-audio.ps1`: reemplazar los dos identificadores de dispositivo por los tuyos
  (`Get-PnpDevice -Class AudioEndpoint -Status OK | Select FriendlyName, InstanceId`).

## 5. Bot de la PC con OpenCode (opcional)
1. Instalar Node y OpenCode (`npm i -g` según su documentación); comprobar `opencode run "hola"`.
2. Crear **otro** bot en @BotFather (un token por programa).
3. Ejecutar `pc/setup-limited-account.ps1` como administrador (revisá los parámetros primero: `-WorkDir`, `-AppDir`, `-DataDrive`, `-ReadFolders`, `-ToolsDir`) y copiar `pc/inner.ps1` a la carpeta de la aplicación.
4. Copiar `pc/bot.js`, `pc/office.js`, `pc/util.js`, `pc/run-as-bot.ps1`, `pc/config.example.json` (como `config.json`) a `%USERPROFILE%\tools\pc-opencode-bot\`; guardar el token en `token`.
5. Probar sin Telegram: `node bot.js --test "Decime hola"`. Luego copiar `pc/iniciar-oculto.vbs` a `shell:startup`.
6. Probar el aislamiento pidiéndole al agente escribir fuera de su carpeta: tiene que fallar.
7. (Opcional) **Recordatorios desde este bot:** en el `config.json` del bot de la PC agregá `"reminders_ssh": "<alias SSH del servidor>"` y, si hace falta,
   `"reminders_cmd": "python ~/phonebot/bot.py"` (la ruta del bot en el servidor). Necesita acceso SSH por clave desde la PC al servidor (sección 1.2).
   Así "recordame mañana a las 10 pagar la luz" lo crea el bot del servidor y te avisa por Telegram; el modelo no interviene. Detalle de seguridad en `SEGURIDAD.md`.
8. (Opcional) **PDF:** para que un PDF recibido se convierta a texto (sin gastar IA) hace falta `pdftotext` (poppler/xpdf). Viene con Git for Windows (`<carpeta de Git>\mingw64\bin\pdftotext.exe`); en Linux, `sudo apt install poppler-utils`. Poné su ruta completa en `"pdftotext"` del `config.json` (el ejemplo ya trae la clave), porque el bot arranca oculto y puede no tener Git en el PATH. Sin esa herramienta el PDF se guarda igual, pero el bot avisa que no pudo extraer el texto (también pasa con PDF escaneados, que son solo imágenes).

9. (Opcional) **Aviso si el bot del celular se cae.** Si ya configuraste `reminders_ssh` (paso 7), el bot de la PC lo vigila solo, sin nada más:
   cada 5 minutos le pregunta al celular por SSH cuándo fue el último "latido" (el bot del celular escribe la hora en `~/j6bot/heartbeat` cada 15 segundos). Si hay **dos fallas seguidas**
   te escribe por Telegram con el motivo (el bot se detuvo, Android cerró Termux o no llega al celular) y, cuando vuelve, te avisa que volvió.
   Se ajusta en el `config.json` del bot de la PC: `"watch_phone_min"` (cada cuántos minutos; `0` = no vigilar), `"watch_stale_sec"` (latido más viejo que esto = caído; 180 por defecto) y
   `"watch_heartbeat"` (archivo de latido en el celular).
   > **Límite:** solo vigila mientras la PC está encendida. El celular no puede avisar su propia caída, así que con la PC apagada no hay aviso.

## 6. Alternativa: una PC vieja como servidor (en vez del celular)

> **⚠ Qué está probado y qué no.** El **bot** corre en Windows y en Linux: se probó en Windows 11 (estado, RAM, disco, ping, instancia única, 52 tests) y los tests
> corren en Linux y en Windows con GitHub Actions. **No se probó en hardware real el arranque automático** (el servicio de systemd de Linux ni la tarea programada
> de Windows) **ni el Wake-on-LAN enviado desde esa otra PC**. Cada persona tiene que probarlo en su equipo.

La idea es la misma que con el celular, pero el equipo que queda siempre encendido es una PC vieja, **con el sistema que ya tenga (Windows o Linux)**: no hace falta
instalar otro. La **PC principal** puede apagarse y hacer su vida normal: el servidor la despierta (Wake-on-LAN) y la apaga o suspende (webhook de PhoneBox),
igual que el celular. El bot es el mismo (`phone/bot.py`).

**Requisitos de la PC vieja**
- **Cable de red (Ethernet).** El Wake-on-LAN casi nunca funciona por Wi-Fi.
- Las dos PC en la **misma red local** (mismo router), con IP fija o reservada para cada una.
- **Python 3.8 o más nuevo.** En Windows: `winget install Python.Python.3.12` (o python.org, marcando *Add python.exe to PATH*). En Linux: `sudo apt install python3`.
- Encendida todo el día: gasta entre 20 y 60 W, bastante más que un celular. Con 1 GB de RAM alcanza.

**Pasos comunes**
1. Hacé la parte de la PC principal igual que arriba: sección 2 (PhoneBox, modo LAN, webhook, huella del certificado) y el Wake-on-LAN de la sección 3, punto 5.
2. En @BotFather creá un bot (`/newbot`) y averiguá tu ID numérico (sección 3, punto 1). Un token por programa: no reutilices el del celular si éste sigue encendido.

### 6.1 La PC vieja tiene Windows (no hace falta instalar otro sistema)
1. Cloná o descargá este repositorio en la PC vieja y abrí PowerShell dentro de la carpeta.
2. Ejecutá:
   ```
   powershell -ExecutionPolicy Bypass -File server-windows\install.ps1
   ```
   La primera vez crea `%USERPROFILE%\phonebot\config.json` y se detiene para que lo edites
   (ID de Telegram, IP y MAC de la **PC principal**, huella del certificado). Volvé a ejecutarlo: pide los dos tokens sin mostrarlos
   (el archivo queda legible solo para tu usuario), crea la tarea programada `PhoneBot` y pregunta si querés desactivar la suspensión automática.
3. El bot arranca cuando inicia sesión ese usuario y se reinicia solo si falla. El registro queda en `bot.log`. Para volver a arrancar solo tras un corte de luz hay
   que activar el inicio de sesión automático (`netplwiz`): hacelo únicamente si el equipo está en un lugar seguro.
4. Probar sin crear la tarea: `install.ps1 -NoTarea` y luego `python bot.py --test`.

### 6.2 La PC vieja tiene Linux
1. Cloná el repositorio y ejecutá `bash server-linux/install.sh`.
   La primera vez crea `~/phonebot/config.json` y se detiene para que lo edites; volvé a ejecutarlo: pide los dos tokens sin mostrarlos
   (permisos 600) e instala el servicio `phonebot` con systemd.
2. Comprobá: `systemctl status phonebot` y el registro con `journalctl -u phonebot -f`.

### Comprobar (los dos casos)
En Telegram: `/estado` y `/pc`. Después `/prender` con la PC principal apagada. Si no despierta, es lo habitual: ver la tabla de Wake-on-LAN de `PROBLEMAS-Y-SOLUCIONES.md`.

**Diferencias con el celular**
- Sin Termux, `termux-wake-lock` ni `run.sh`: systemd (Linux) o la tarea programada (Windows) reinician el bot y lo arrancan con el sistema.
- La batería no se muestra (el bot la omite si no existe `termux-battery-status`).
- `/estado` usa el nombre de `server_name` (en el ejemplo, "Servidor").
- El panel de PhoneBox sigue siendo opcional: sin celular, podés usar cualquier pantalla.
