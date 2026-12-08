# Corre DENTRO de la cuenta limitada opencode-bot (Windows PowerShell 5.1).
# Ejecuta "opencode run", con tiempo limite y cancelacion por archivo.
param(
  [string]$Work, [string]$Exe, [string]$PromptFile, [string]$Cont, [string]$Model,
  [int]$Timeout, [string]$Out, [string]$StopFile
)
$ErrorActionPreference = 'Stop'
Set-Location $Work
$exe = $Exe
$msg = [IO.File]::ReadAllText($PromptFile, [Text.Encoding]::UTF8)

# Escapar para la linea de comandos de Windows: comillas y barras antes de comillas
$esc = [regex]::Replace($msg, '(\\*)"', '$1$1\"')
$esc = [regex]::Replace($esc, '(\\+)$', '$1$1')

$a = 'run'
if ($Cont -eq '1') { $a += ' --continue' }
if ($Model -and $Model -ne '-') { $a += ' --model ' + $Model }
$a += ' --auto "' + $esc + '"'

Remove-Item $StopFile -ErrorAction SilentlyContinue
$p = Start-Process $exe -ArgumentList $a -NoNewWindow -PassThru -WorkingDirectory $Work `
      -RedirectStandardOutput $Out -RedirectStandardError ($Out + '.err')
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
