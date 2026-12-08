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

## 6. Alternativa: una PC vieja como servidor (en vez del celular)

> **⚠ No probado en hardware real.** Esta sección y la carpeta `server-linux/` se escribieron a partir del código y se comprobaron solo en su forma
> (los tests verifican que los archivos tengan la estructura esperada y el bot corre en Linux, porque Termux ya es Linux). El arranque automático y
> el Wake-on-LAN desde otra máquina **no se probaron**. Cada persona tiene que probarlo en su equipo.

La idea es la misma que con el celular, pero el equipo que queda siempre encendido es una PC vieja. La **PC principal** puede apagarse y hacer su vida
normal: el servidor la despierta (Wake-on-LAN) y la apaga o suspende (webhook de PhoneBox), igual que el celular. El bot es el mismo (`phone/bot.py`).

**Requisitos de la PC vieja**
- **Cable de red (Ethernet).** El Wake-on-LAN casi nunca funciona por Wi-Fi.
- Las dos PC en la **misma red local** (mismo router), con IP fija o reservada para cada una.
- Linux con systemd (Debian o Ubuntu Server) y Python 3 (`sudo apt install python3 openssh-server`). Con 1 GB de RAM alcanza.
- Encendida todo el día: gasta entre 20 y 60 W, bastante más que un celular.

**Pasos**
1. Hacé la parte de la PC principal igual que arriba: sección 2 (PhoneBox, modo LAN, webhook, huella del certificado) y el Wake-on-LAN de la sección 3, punto 5.
2. En @BotFather creá un bot (`/newbot`) y averiguá tu ID numérico (sección 3, punto 1). Un token por programa: no reutilices el del celular si éste sigue encendido.
3. En la PC vieja, cloná el repositorio y ejecutá:
   ```
   bash server-linux/install.sh
   ```
   La primera vez crea `~/phonebot/config.json` a partir de `server-linux/config.example.json` y se detiene para que lo edites
   (ID de Telegram, IP y MAC de la **PC principal**, huella del certificado). Volvé a ejecutarlo: pide los dos tokens sin mostrarlos
   (quedan con permisos 600) e instala el servicio `phonebot` con systemd.
4. Comprobá: `systemctl status phonebot`, el registro con `journalctl -u phonebot -f`, y en Telegram `/estado` y `/pc`.
5. Probá `/prender` con la PC principal apagada. Si no despierta, es lo habitual: ver la tabla de Wake-on-LAN de `PROBLEMAS-Y-SOLUCIONES.md`.

**Diferencias con el celular**
- Sin Termux, `termux-wake-lock` ni `run.sh`: systemd reinicia el bot solo si se cae (`Restart=always`) y lo arranca con el sistema.
- La batería no se muestra (el bot la omite si no existe `termux-battery-status`).
- `/estado` usa el nombre de `server_name` (en el ejemplo, "Servidor").
- Los registros van a `journalctl`, no a un archivo.
- El panel de PhoneBox sigue siendo opcional: sin celular, podés usar cualquier pantalla.
