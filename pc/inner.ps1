# Corre DENTRO de la cuenta limitada opencode-bot (Windows PowerShell 5.1).
# Ejecuta "opencode run", con tiempo limite y cancelacion por archivo.
param(
  [string]$Work, [string]$Exe, [string]$PromptFile, [string]$Cont, [string]$Model,
  [int]$Timeout, [string]$Out, [string]$StopFile, [string]$Mode = 'run', [string]$Attach = 'none'
)
$ErrorActionPreference = 'Stop'
Set-Location $Work
$exe = $Exe
$msg = [IO.File]::ReadAllText($PromptFile, [Text.Encoding]::UTF8)

# Escapar para la linea de comandos de Windows: comillas y barras antes de comillas
$esc = [regex]::Replace($msg, '(\\*)"', '$1$1\"')
$esc = [regex]::Replace($esc, '(\\+)$', '$1$1')

if ($Mode -eq 'models') {
  $a = 'models'          # solo lista los modelos disponibles para esta cuenta
} else {
  $a = 'run'
  if ($Cont -eq '1') { $a += ' --continue' }
  if ($Model -and $Model -ne 'default' -and $Model -ne '-') { $a += ' --model ' + $Model }
  if ($Attach -and $Attach -ne 'none') { $a += ' --file "' + $Attach + '"' }
  $a += ' --auto "' + $esc + '"'
}

Remove-Item $StopFile -ErrorAction SilentlyContinue
if ($Mode -eq 'models') {
  # "opencode models" usa un servicio local con puerto fijo; esta cuenta usa el suyo (28895) y lo para al terminar
  $q = '"'
  $cmdline = '/c "' + $q + $exe + $q + ' service set port 28895 >nul 2>&1 & ' + $q + $exe + $q + ' models & ' + $q + $exe + $q + ' service stop >nul 2>&1"'
  $p = Start-Process "$env:SystemRoot\System32\cmd.exe" -ArgumentList $cmdline -NoNewWindow -PassThru -WorkingDirectory $Work `
        -RedirectStandardOutput $Out -RedirectStandardError ($Out + '.err')
} else {
  $p = Start-Process $exe -ArgumentList $a -NoNewWindow -PassThru -WorkingDirectory $Work `
        -RedirectStandardOutput $Out -RedirectStandardError ($Out + '.err')
}
$t0 = Get-Date
$motivo = ''
while (-not $p.HasExited) {
  Start-Sleep -Milliseconds 700
  if (Test-Path $StopFile) { $motivo = 'cancelado'; break }
  if (((Get-Date) - $t0).TotalSeconds -gt $Timeout) { $motivo = 'tiempo'; break }
}
if ($motivo) {
  & taskkill.exe /PID $p.Id /T /F | Out-Null
  Set-Content ($Out + '.status') $motivo
} else {
  Set-Content ($Out + '.status') ('fin ' + $p.ExitCode)
}
