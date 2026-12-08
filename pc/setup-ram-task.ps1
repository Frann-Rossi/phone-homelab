# Crea una tarea programada ELEVADA que vacia la lista standby de la RAM con RAMMap (Sysinternals).
# PhoneBox la dispara con "schtasks /run /tn PhoneBox-LimpiarRAM" sin pedir UAC cada vez.
# EJECUTAR COMO ADMINISTRADOR, una sola vez.
param([string]$RamMap = (Join-Path $env:USERPROFILE 'tools\RAMMap\RAMMap64.exe'))
if (-not (Test-Path $RamMap)) {
  New-Item -ItemType Directory -Force (Split-Path $RamMap) | Out-Null
  Invoke-WebRequest 'https://download.sysinternals.com/files/RAMMap.zip' -OutFile "$env:TEMP\RAMMap.zip" -UseBasicParsing
  Expand-Archive "$env:TEMP\RAMMap.zip" (Split-Path $RamMap) -Force
  if ((Get-AuthenticodeSignature $RamMap).Status -ne 'Valid') { throw 'Firma de RAMMap invalida' }
}
$a  = New-ScheduledTaskAction -Execute $RamMap -Argument '-accepteula -Es'      # -Es = vaciar standby
$p  = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
$st = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName 'PhoneBox-LimpiarRAM' -Action $a -Principal $p -Settings $st -Force | Out-Null
Write-Host 'Tarea PhoneBox-LimpiarRAM creada.'
