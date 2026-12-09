# Crea una tarea programada ELEVADA que libera RAM con RAMMap (Sysinternals): primero vacia la memoria de trabajo de los
# programas (-Ew: lo que esta "en uso" pasa a la lista standby) y despues vacia esa lista (-Et), asi la RAM queda realmente libre.
# Pensado para una PC lenta por poca RAM; en una PC con mucha RAM casi no se nota (y la cache vaciada se vuelve a llenar).
# PhoneBox la dispara con "schtasks /run /tn PhoneBox-LimpiarRAM" sin pedir UAC cada vez.
# EJECUTAR COMO ADMINISTRADOR, una sola vez.
param([string]$RamMap = (Join-Path $env:USERPROFILE 'tools\RAMMap\RAMMap64.exe'))
$ErrorActionPreference = 'Stop'          # si algo falla, que se detenga y avise (no diga "creada" sin estarlo)
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Este script hay que ejecutarlo como ADMINISTRADOR: abrir PowerShell con clic derecho > Ejecutar como administrador.'
}
if (-not (Test-Path $RamMap)) {
  New-Item -ItemType Directory -Force (Split-Path $RamMap) | Out-Null
  Invoke-WebRequest 'https://download.sysinternals.com/files/RAMMap.zip' -OutFile "$env:TEMP\RAMMap.zip" -UseBasicParsing
  Expand-Archive "$env:TEMP\RAMMap.zip" (Split-Path $RamMap) -Force
  if ((Get-AuthenticodeSignature $RamMap).Status -ne 'Valid') { throw 'Firma de RAMMap invalida' }
}
# dos pasos seguidos (RAMMap hace una cosa por ejecucion): -Ew = memoria de trabajo de los programas, -Et = lista standby
$a  = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c ""{0}" -accepteula -Ew & "{0}" -Et"' -f $RamMap)
$p  = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
$st = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName 'PhoneBox-LimpiarRAM' -Action $a -Principal $p -Settings $st -Force | Out-Null
Write-Host 'Tarea PhoneBox-LimpiarRAM creada.'
