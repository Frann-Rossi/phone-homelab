# Problemas reales y cómo se resolvieron

Registro de lo que falló durante el proyecto, con la causa. Es lo que más ahorra tiempo al repetirlo.

## Celular / Termux

| Síntoma | Causa | Solución |
|---|---|---|
| `adb install` rechazado | Play Protect verifica las apps instaladas por ADB | desactivar Play Protect a mano en el celular |
| Termux:Boot no ejecutaba el script | faltaba abrir la app una vez; luego, Termux no permitía llamadas externas | abrir Termux:Boot una vez y poner `allow-external-apps = true` en `~/.termux/termux.properties` |
| El script de arranque solo corre tras desbloquear | Android arranca en modo cifrado hasta el primer desbloqueo | esperado; desbloquear después de reiniciar |
| `PermissionError` leyendo `/proc/uptime`; `os.getloadavg` falla | Android restringe `/proc` a las apps | `time.clock_gettime(time.CLOCK_BOOTTIME)` y capturar `(OSError, AttributeError)` |
| `run.sh` fallaba con `done^M` | finales de línea CRLF al copiar desde Windows | `sed -i 's/\r$//' run.sh` |
| `pgrep -f` encontraba su propia línea de comandos | el patrón coincidía con el comando que lo lanzaba | usar `pgrep -x` o patrones que no aparezcan en el propio comando |
| La batería no se podía leer | Android no la expone a Termux | app Termux:API + `pkg install termux-api` → `termux-battery-status` |
| La app de PhoneBox necesitaba un WebView más nuevo | el WebView del sistema (Android 10) estaba desactualizado | instalar un canal más nuevo de Android System WebView y activarlo con `cmd webviewupdate set-webview-implementation <paquete>` |
| El panel dejaba de funcionar al desenchufar el cable | el modo USB depende del cable | activar el modo Wi-Fi de PhoneBox (puerto LAN con TLS) y abrir la app con la dirección de la PC |

## Wake-on-LAN

| Síntoma | Causa / notas |
|---|---|
| Despertaba desde suspensión pero no desde apagado total | combinación de BIOS y Windows. Se revisó: *Encender por PCI-E* habilitado, NIC con "Reactivar en Magic Packet", Inicio rápido de Windows, ErP en la BIOS. En este equipo terminó funcionando al reintentar, **sin poder atribuirlo con certeza a un solo ajuste**. |
| Aviso falso "PhoneBox no está activo" tras `/prender` | el bot avisaba apenas la PC respondía al ping, mientras Windows aún arrancaba; ahora espera hasta 5 min a que PhoneBox responda y el aviso automático de cambio de estado espera 6 min |
| Con arranque doble Windows/Ubuntu | WoL arranca la entrada predeterminada de GRUB: poner Windows por defecto (`GRUB_DEFAULT` + `update-grub`, o la BIOS) |

## PhoneBox

| Síntoma | Causa | Solución |
|---|---|---|
| Regla "push" no encontraba el atajo | el agente normaliza los ids con guiones (`bot_apagar` → `bot-apagar`) | usar guiones en ids de atajos y reglas (la **clave** del webhook puede seguir con guion bajo) |
| Widget de GitHub sin datos tras reiniciar el agente | el agente reiniciado no veía `gh` en el PATH | reiniciarlo con el PATH de máquina+usuario refrescado |
| La API de ajustes no sirve para respaldar | oculta los secretos | editar el JSON de configuración con el agente parado, con copia de seguridad previa |
| Ocultar botones del panel sin romper las reglas | las reglas necesitan que el atajo exista | el widget `shortcuts` acepta `options.ids`: listar solo los atajos visibles |

## Windows / PowerShell

| Síntoma | Causa | Solución |
|---|---|---|
| `Start-Process -Credential` hace que el programa use **tu** perfil | hereda las variables de entorno del proceso padre | agregar `-LoadUserProfile -UseNewEnvironment` |
| `-Credential` falla con "Acceso denegado" / error `8009001d` desde Windows PowerShell 5.1 | comportamiento del 5.1 en esa máquina | lanzar con PowerShell 7 (`pwsh`) |
| La cuenta limitada no podía **leer** archivos de `D:\` | `icacls … (W)` incluye `SYNCHRONIZE`; denegarlo impide abrir archivos | fijar los derechos exactos con .NET (`WriteData, AppendData, …`, sin `Synchronize`) |
| Comillas rotas al pasar el pedido a `opencode run` | Windows PowerShell 5.1 no escapa comillas internas al llamar a un ejecutable | escapar `\"` y duplicar barras antes de comillas, y pasar la línea de argumentos ya armada |
| No se puede matar el proceso del otro usuario desde el bot | un proceso no administrador no puede terminar procesos de otra cuenta | el script **interno** vigila un archivo `stop` y un tiempo máximo, y se mata a sí mismo |
| `Remove-Item` con comodín bloqueado | protección de rutas del entorno | borrar archivo por archivo con `-LiteralPath` |
| Script elevado que "no hacía nada" | error de sintaxis (`if {} else {} \| Out-File`: no se puede encadenar una tubería después de un `if`) | asignar a una variable y escribir después; **siempre** registrar la salida del script elevado en un archivo de log |
| El script decía "Ejecutar como administrador" estando elevado | `IsInRole('Administrator')` compara con un grupo de ese nombre, que en Windows en español se llama "Administradores" | usar `[Security.Principal.WindowsBuiltInRole]::Administrator`, que no depende del idioma |
| Contraseña aleatoria con `System.Web.Security.Membership` | no existe en .NET moderno (PowerShell 7) | generar con `RandomNumberGenerator` |
| Un `-` suelto como valor (`-Model -`) hacía fallar `inner.ps1` con "el valor del argumento name no es válido" | Windows PowerShell 5.1 interpreta un `-` solo como un parámetro sin nombre | usar una palabra (`default`) como valor "vacío" |
| El bot no respondía a una foto | el código ignoraba todo mensaje sin `text` (una foto trae `photo` y, como mucho, `caption`) | descargar la imagen con `getFile`, guardarla en la carpeta de trabajo y adjuntarla con `opencode run --file`; solo algunos modelos gratuitos ven imágenes (`big-pickle` no) |
| Un archivo adjunto con espacios en el nombre devolvía "File not found" (o `-Algo` se tomaba como parámetro) | la ruta viaja por la línea de comandos entre dos PowerShell y Start-Process no entrecomilla los argumentos con espacios | guardar los archivos con un nombre seguro (sin acentos, espacios ni símbolos) |
| Dos archivos enviados juntos: el segundo recibía "Estoy ocupado" | cada mensaje se atendía en paralelo, sin esperar al anterior | cola: los pedidos y archivos se atienden en orden; los comandos (`/parar`, `/estado`…) siguen respondiendo al instante |
| `opencode models` con la cuenta limitada fallaba con "puerto 28894 en uso" | `opencode models` arranca un servicio local con puerto fijo y la sesión del dueño ya lo usa | la cuenta limitada configura su propio puerto (`opencode service set port 28895`), lista los modelos y para el servicio al terminar |

## Telegram

| Síntoma | Solución |
|---|---|
| `chat not found` al enviar el primer mensaje | el usuario tiene que escribirle `/start` al bot nuevo antes de que el bot pueda escribirle |
| Dos programas con el mismo bot | solo uno puede hacer `getUpdates` por token: un bot por programa |
| Token expuesto en una conversación | `/revoke` en @BotFather, copiar el token nuevo al portapapeles y guardarlo desde un script sin mostrarlo |
