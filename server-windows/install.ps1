# Instala el bot en una PC vieja con Windows: lo deja como tarea programada que arranca al iniciar sesion y se reinicia si falla.
# La parte del bot esta probada en Windows; el arranque automatico (tarea programada) NO esta probado en hardware real.
# Uso:  powershell -ExecutionPolicy Bypass -File server-windows\install.ps1 [-Dir C:\ruta] [-NoTarea]
param(
  [string]$Dir = (Join-Path $env:USERPROFILE 'phonebot'),
  [switch]$NoTarea            # solo copia el bot y guarda los secretos; no crea la tarea (util para probar)
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

# --- Python real (no el acceso directo de la Microsoft Store) ---
$py = $null
foreach ($c in @('python', 'py')) {
  $cmd = Get-Command $c -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source -notmatch 'WindowsApps') { $py = $cmd.Source; break }
}
if (-not $py) {
  Write-Host 'No encontre Python. Instalalo con:  winget install Python.Python.3.12   (o desde python.org, marcando "Add python.exe to PATH") y volve a ejecutar.'
  exit 1
}
$exe = (& $py -c 'import sys; print(sys.executable)').Trim()
$pyw = Join-Path (Split-Path $exe) 'pythonw.exe'      # igual que python.exe pero sin ventana de consola
if (-not (Test-Path $pyw)) { $pyw = $exe }

# --- Archivos ---
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Copy-Item (Join-Path $repo 'phone\bot.py') (Join-Path $Dir 'bot.py') -Force
$cfg = Join-Path $Dir 'config.json'
if (-not (Test-Path $cfg)) {
  Copy-Item (Join-Path $repo 'server-windows\config.example.json') $cfg
  Write-Host "Cree $cfg con valores de ejemplo."
  Write-Host 'Editalo (ID de Telegram, IP y MAC de la PC principal, huella del certificado) y volve a ejecutar este script.'
  exit 0
}

# --- Secretos: se piden sin mostrarlos y el archivo queda legible solo para tu usuario ---
$yo = [Security.Principal.WindowsIdentity]::GetCurrent().Name
function Guardar($nombre, $texto) {
  $f = Join-Path $Dir $nombre
  if ((Test-Path $f) -and (Get-Item $f).Length -gt 0) { return }
  $s = Read-Host $texto -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { $plano = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
  [IO.File]::WriteAllText($f, $plano, (New-Object Text.UTF8Encoding($false)))
  icacls $f /inheritance:r /grant:r "${yo}:(R,W)" | Out-Null
}
Guardar 'token' 'Token del bot (de @BotFather)'
Guardar 'webhook_token' 'Token del webhook de PhoneBox'

if ($NoTarea) { Write-Host "Listo (sin tarea). Para probar:  & '$exe' '$Dir\bot.py' --test"; exit 0 }

# --- Tarea programada: arranca al iniciar sesion y se reinicia sola si se cae ---
$accion = New-ScheduledTaskAction -Execute $pyw -Argument ('"{0}"' -f (Join-Path $Dir 'bot.py')) -WorkingDirectory $Dir
$disparador = New-ScheduledTaskTrigger -AtLogOn -User $yo
$ajustes = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'PhoneBot' -Action $accion -Trigger $disparador -Settings $ajustes `
  -Description 'Bot de Telegram del servidor casero (Wake-on-LAN, recordatorios, alertas)' -Force | Out-Null
Start-ScheduledTask -TaskName 'PhoneBot'

# --- Que el equipo no se suspenda solo (es un servidor): cambio de configuracion del sistema, se pide confirmacion ---
$r = Read-Host 'Desactivar la suspension automatica de esta PC cuando esta enchufada? (s/N)'
if ($r -match '^[sSyY]') { powercfg /change standby-timeout-ac 0; Write-Host 'Suspension desactivada (con corriente).' }

Write-Host "Listo. Tarea 'PhoneBot' creada y en marcha. Registro: $Dir\bot.log"
Write-Host 'El bot arranca cuando inicia sesion este usuario. Si el equipo debe volver solo despues de un corte de luz, activa el inicio de sesion automatico (netplwiz) solo si esta en un lugar seguro.'
