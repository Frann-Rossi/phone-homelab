# Crea la cuenta local limitada "opencode-bot" y la carpeta de trabajo con permisos acotados.
# EJECUTAR COMO ADMINISTRADOR, con PowerShell 7 (pwsh), con el MISMO usuario que va a correr el bot
# (la credencial se cifra con DPAPI y solo ese usuario puede leerla).
#
# Resultado:
#   - usuario local sin privilegios, oculto de la pantalla de inicio de sesion
#   - ESCRITURA solo en $WorkDir (ahi puede crear/editar/borrar)
#   - LECTURA del resto del disco de datos, de OpenCode y de las carpetas de $ReadFolders
#   - NO puede leer tu perfil de usuario (.ssh, tokens, config de otras apps) porque esta protegido por defecto
#
# Probado en Windows 11 Pro. Los pasos de ACL usan .NET a proposito: con icacls, el derecho simple "W"
# incluye SYNCHRONIZE y, al negarlo, la cuenta tampoco puede ABRIR archivos para leerlos.
param(
  [string]$Name      = 'opencode-bot',
  [string]$WorkDir   = 'D:\OpenCodeBot',
  [string]$AppDir    = 'D:\OpenCodeBot-app',     # guarda inner.ps1 (solo lectura para la cuenta limitada)
  [string]$DataDrive = 'D:\',                    # disco donde se NIEGA escribir (menos $WorkDir)
  [string[]]$ReadFolders = @(),                  # carpetas extra de solo lectura, ej: el Escritorio
  [string]$ToolsDir  = (Join-Path $env:USERPROFILE 'tools\pc-opencode-bot')   # donde se guarda cred.xml
)
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Ejecutar como administrador.'
}
$user = "$env:COMPUTERNAME\$Name"
New-Item -ItemType Directory -Force $ToolsDir, $WorkDir, (Join-Path $WorkDir '.bot'), $AppDir | Out-Null

# 1) usuario con contrasena aleatoria (no se muestra ni se guarda en claro)
$chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!#$%*-_=+'.ToCharArray()
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Fill($b)
$plain = 'Aa1!' + (-join ($b | ForEach-Object { $chars[$_ % $chars.Length] }))
$sec = ConvertTo-SecureString $plain -AsPlainText -Force
if (Get-LocalUser -Name $Name -ErrorAction SilentlyContinue) { Set-LocalUser -Name $Name -Password $sec }
else {
  New-LocalUser -Name $Name -Password $sec -FullName 'OpenCode bot (limitado)' `
    -Description 'Cuenta limitada para el bot de Telegram' -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires | Out-Null
}
Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $Name -ErrorAction SilentlyContinue   # grupo Usuarios
(New-Object System.Management.Automation.PSCredential($user, $sec)) | Export-Clixml (Join-Path $ToolsDir 'cred.xml')
$plain = $null

# 2) ocultar de la pantalla de inicio de sesion
$k = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList'
if (-not (Test-Path $k)) { New-Item $k -Force | Out-Null }
New-ItemProperty $k -Name $Name -Value 0 -PropertyType DWord -Force | Out-Null

# 3) NEGAR escritura en todo el disco de datos (sin Synchronize) ...
$acl = Get-Acl $DataDrive
foreach ($r in @($acl.Access | Where-Object { "$($_.IdentityReference)" -eq $user -and $_.AccessControlType -eq 'Deny' -and -not $_.IsInherited })) { [void]$acl.RemoveAccessRule($r) }
$deny = [Security.AccessControl.FileSystemRights]'WriteData, AppendData, WriteExtendedAttributes, WriteAttributes, DeleteSubdirectoriesAndFiles, Delete'
$acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($user, $deny, 'ContainerInherit, ObjectInherit', 'None', 'Deny')))
Set-Acl $DataDrive $acl

# 4) ... y PERMITIR modificar solo en la carpeta de trabajo (una regla explicita gana a la denegacion heredada)
$acl = Get-Acl $WorkDir
$acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($user, 'Modify', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
Set-Acl $WorkDir $acl

# 5) lectura/ejecucion de OpenCode (npm global del usuario) y de carpetas extra
$read = @("$env:APPDATA\npm") + $ReadFolders
foreach ($p in $read) {
  $acl = Get-Acl -LiteralPath $p
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($user, 'ReadAndExecute', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
  Set-Acl -LiteralPath $p $acl
}
Write-Host "Listo. Copiar inner.ps1 a $AppDir y probar con run-as-bot.ps1. Credencial en $ToolsDir\cred.xml"
