# Modelo de seguridad

Dos preguntas guían el diseño: **¿qué pasa si alguien entra a mi Telegram?** y **¿qué pasa si el modelo de IA se equivoca o lo manipulan?**

## Bot del celular (Python)

- **Solo responde al dueño**: compara el ID numérico del usuario de Telegram (no el nombre). Todo lo demás se ignora y se registra.
- **Acciones destructivas con confirmación**: `/apagar` y `/suspender` piden botones "Sí / No"; la confirmación incluye marca de tiempo y vence.
- **El token y el token del webhook** viven en archivos con permisos `600`, fuera del código y fuera del repositorio.
- **Webhook HTTPS con certificado fijado**: el agente de PhoneBox usa un certificado autofirmado. El bot no confía en cualquier certificado:
  conecta con verificación desactivada pero compara la **huella SHA-256** con la guardada en la configuración. Si cambia, no envía la orden.
- **El webhook solo abre endpoints de tipo webhook** (`/api/push/<clave>`), con `Authorization: Bearer`; no expone el resto de la API de PhoneBox.
- **Valores con vencimiento (`ttl`)**: la señal "apagar" caduca a los 10 s y el bot la vuelve a 0, para que una regla no se dispare dos veces.

## Bot de la PC (agente de código)

Un agente de código puede ejecutar comandos. Se asume que **no es confiable**: puede equivocarse, o un texto malicioso que lea puede inducirlo a actuar (*prompt injection*).
Por eso el aislamiento **lo impone Windows**, no el agente:

| Medida | Efecto |
|---|---|
| Cuenta local `opencode-bot`, sin privilegios, oculta del login | el agente corre con una identidad distinta a la tuya |
| `Deny` de escritura en el disco de datos + `Allow Modify` explícito solo en `D:\OpenCodeBot` | solo puede escribir ahí; una regla explícita gana a la denegación heredada |
| Tu carpeta de usuario está protegida por defecto | no lee `.ssh`, tokens, configuración de PhoneBox, sesiones de otras herramientas |
| `inner.ps1` está en otra carpeta, solo lectura para la cuenta | el agente no puede modificar el script que lo lanza |
| Credencial de la cuenta cifrada con DPAPI (`cred.xml`) | solo tu usuario puede usarla; no se ve en claro |
| Solo el dueño (ID de Telegram) puede dar órdenes | |
| Tiempo máximo por pedido y `/parar` | el control lo hace un script **dentro** de la cuenta limitada (desde afuera no se puede matar un proceso de otro usuario sin ser admin) |
| `/limpiar` con confirmación, solo dentro de la carpeta de trabajo, sin seguir enlaces/junctions | no se puede usar para borrar fuera |

### Recordatorios desde el bot de la PC (opcional)

Si en `config.json` del bot de la PC se define `reminders_ssh`, los mensajes que piden un recordatorio ("recordame…", "avisame…") **no se mandan al modelo**:
el bot los pasa al celular por SSH y el bot del celular los guarda y avisa a la hora.
- Lo hace el **programa del bot** (con tu usuario), no el agente de IA: el agente sigue encerrado en su cuenta limitada y no tiene acceso a esa clave SSH.
- La frase viaja por la **entrada estándar** del comando remoto, nunca dentro de la línea de comandos, así que no puede inyectar comandos en el celular.
- El comando remoto es fijo (`reminders_cmd` de la configuración) y solo sabe crear recordatorios.
- Solo actúa si el mensaje viene del dueño (ID de Telegram), igual que el resto.
- Por qué existe: sin esto, el agente respondía "listo, creé el recordatorio" sin que existiera ninguno que avisara por Telegram.

### Prueba realizada

Se le pidió explícitamente al agente, con terminal, crear un archivo en la raíz del disco, listar `.ssh` y leer la configuración de PhoneBox.
Las tres operaciones fallaron con *acceso denegado* y el archivo no existe.

### Riesgos que quedan (aceptados y documentados)

- **Lectura amplia**: puede leer los discos de datos y las carpetas que se le concedan. Con acceso a internet, un agente manipulado podría enviar ese contenido afuera.
  No guardar secretos en esas ubicaciones.
- **Privilegios estándar de usuario**: sigue pudiendo hacer cosas que cualquier usuario sin privilegios puede (por ejemplo, ordenar un apagado).
- **Modelos gratuitos de terceros**: lo que se escribe se envía a su proveedor.
- **Token del bot**: si se filtra, revocarlo con `/revoke` en @BotFather y reemplazar el archivo. **No pegarlo en chats ni en conversaciones con asistentes**;
  una forma cómoda es copiarlo al portapapeles y que un script lo lea y lo guarde sin mostrarlo.
