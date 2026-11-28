<# Stops ONLY the processes recorded by dev-up.ps1 (and the project-local Postgres cluster with -Db). #>
param([switch]$Db)
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root '.localdb\pids.txt'
if (Test-Path $pidFile) {
  foreach ($line in Get-Content $pidFile) {
    $name, $id = $line -split '=', 2
    $proc = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($proc) { Stop-Process -Id $id -Force; Write-Host "stopped $name ($id)" }
  }
  Remove-Item $pidFile
}
if ($Db) { & 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' -D (Join-Path $root '.localdb\data') stop -m fast }
