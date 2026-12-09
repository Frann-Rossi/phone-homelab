# Corre DENTRO de la cuenta limitada opencode-bot (Windows PowerShell 5.1).
# Ejecuta "opencode run", con tiempo limite y cancelacion por archivo.
# Modos: run (pedido), models (lista de modelos), sessions (lista de sesiones de esta cuenta), stats (uso: hoy, 7 dias y total), session-delete (borra una; el id va en el archivo del pedido)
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

# Los modos de consulta usan un servicio local de OpenCode con puerto fijo; esta cuenta usa el suyo (28895) y lo para al terminar
$consultas = @()
if ($Mode -eq 'models') {
  $consultas += 'models'
} elseif ($Mode -eq 'sessions') {
  $consultas += 'session list --format table --max-count 100'
} elseif ($Mode -eq 'stats') {
  # las lineas @@... separan cada salida (las lee parseStats en util.js)
  $consultas += '@@hoy'; $consultas += 'stats --days 0 --json'
  $consultas += '@@7d'; $consultas += 'stats --days 7 --models --cost --json'
  $consultas += '@@total'; $consultas += 'stats --all --json'
} elseif ($Mode -eq 'session-delete') {
  $ids = @($msg -split '\s+' | Where-Object { $_ })
  if (-not $ids.Count) { throw 'no hay sesiones para borrar' }
  foreach ($id in $ids) {
    if ($id -notmatch '^ses_\w+$') { throw 'id de sesion invalido' }      # nunca se arma un comando con texto libre
    $consultas += 'session delete ' + $id
  }
}

if ($consultas.Count) {
  $a = ''
} else {
  $a = 'run'
  if ($Cont -eq '1') { $a += ' --continue' }
  if ($Model -and $Model -ne 'default' -and $Model -ne '-') { $a += ' --model ' + $Model }
  if ($Attach -and $Attach -ne 'none') { $a += ' --file "' + $Attach + '"' }
  $a += ' --auto "' + $esc + '"'
}

Remove-Item $StopFile -ErrorAction SilentlyContinue
if ($consultas.Count) {
  $q = '"'
  $cmds = ($consultas | ForEach-Object { if ($_ -like '@@*') { 'echo ' + $_ } else { $q + $exe + $q + ' ' + $_ } }) -join ' & '
  $cmdline = '/c "' + $q + $exe + $q + ' service set port 28895 >nul 2>&1 & ' + $cmds + ' & ' + $q + $exe + $q + ' service stop >nul 2>&1"'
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
