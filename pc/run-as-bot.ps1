# Lanza inner.ps1 con la cuenta limitada "opencode-bot".
# La credencial esta cifrada con DPAPI (cred.xml): solo la puede leer el usuario que la creo.
# Ejecutar con PowerShell 7 (pwsh): con Windows PowerShell 5.1 -Credential falla en algunos equipos.
param([string]$PromptFile, [string]$Cont, [string]$Model, [int]$Timeout, [string]$Out, [string]$StopFile, [string]$Mode = 'run', [string]$Attach = 'none')

# --- AJUSTAR ---
$WorkDir = 'D:\OpenCodeBot'          # unica carpeta donde la cuenta limitada puede escribir
$AppDir  = 'D:\OpenCodeBot-app'      # aca vive inner.ps1 (la cuenta limitada solo puede leerlo)
$OpenCodeExe = Join-Path $env:APPDATA 'npm\node_modules\@opencode\cli\bin\opencode.exe'
# ---------------

$cred = Import-Clixml "$PSScriptRoot\cred.xml"
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$args2 = @('-NoProfile','-ExecutionPolicy','Bypass','-File',"$AppDir\inner.ps1",
  '-Work',$WorkDir,'-Exe',$OpenCodeExe,'-PromptFile',$PromptFile,'-Cont',$Cont,'-Model',$Model,
  '-Timeout',$Timeout,'-Out',$Out,'-StopFile',$StopFile,'-Mode',$Mode,'-Attach',$Attach)
Start-Process $ps -Credential $cred -WorkingDirectory 'C:\Users\Public' -LoadUserProfile -UseNewEnvironment `
  -Wait -WindowStyle Hidden -RedirectStandardOutput ($Out + '.inner') -RedirectStandardError ($Out + '.inner.err') -ArgumentList $args2
