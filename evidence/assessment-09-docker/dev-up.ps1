<#
  Starts the whole EduSphere stack locally WITHOUT Docker (Windows / PowerShell):
    PostgreSQL (project-local cluster, :5440) -> FastAPI (:8010) -> Express API (:4010) -> worker -> Next.js (:3000)
  Safe by design: refuses to start if a port is already used by something else, and dev-down.ps1 only stops PIDs recorded here.
  Usage:  powershell -File scripts/dev-up.ps1 [-Rebuild]
#>
param([switch]$Rebuild)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$state = Join-Path $root '.localdb'
New-Item -ItemType Directory -Force $state | Out-Null
$pidFile = Join-Path $state 'pids.txt'
$pg = 'C:\Program Files\PostgreSQL\18\bin'
if (-not (Test-Path (Join-Path $root '.env'))) { throw 'Missing .env - copy .env.example to .env and set placeholders.' }

function Test-PortFree($port) { -not (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }
function Wait-Http($url, $secs = 40) {
  for ($i = 0; $i -lt $secs; $i++) { try { if ((Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2).StatusCode -lt 500) { return } } catch {} ; Start-Sleep 1 }
  throw "Timed out waiting for $url"
}
$pids = @()
function Start-Svc($name, $file, $argv, $workdir, $envs) {
  foreach ($k in $envs.Keys) { Set-Item -Path "Env:$k" -Value $envs[$k] }
  $p = Start-Process -FilePath $file -ArgumentList $argv -WorkingDirectory $workdir -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $state "$name.out.log") -RedirectStandardError (Join-Path $state "$name.err.log")
  $script:pids += "$name=$($p.Id)"; Write-Host "started $name (pid $($p.Id))"
}

# 1. PostgreSQL (project-local cluster; never touches an existing server)
if (-not (Test-Path (Join-Path $state 'data'))) {
  Set-Content -Path (Join-Path $state 'pw.txt') -Value 'edusphere_dev' -NoNewline
  & "$pg\initdb.exe" -D (Join-Path $state 'data') -U edusphere --pwfile=(Join-Path $state 'pw.txt') -A scram-sha-256 -E UTF8 | Out-Null
}
if (Test-PortFree 5440) {
  Start-Process -FilePath "$pg\pg_ctl.exe" -ArgumentList '-D', (Join-Path $state 'data'), '-o', '"-p 5440"', '-l', (Join-Path $state 'pg.log'), 'start' -WindowStyle Hidden -Wait
  Start-Sleep 3
  $env:PGPASSWORD = 'edusphere_dev'
  foreach ($db in 'edusphere', 'edusphere_test') {
    $exists = & "$pg\psql.exe" -U edusphere -h localhost -p 5440 -d postgres -tAc "select 1 from pg_database where datname='$db'"
    if (-not $exists) { & "$pg\psql.exe" -U edusphere -h localhost -p 5440 -d postgres -c "create database $db" | Out-Null }
  }
} else { Write-Host 'port 5440 already in use - assuming the EduSphere database is running' }

# 2. Other services: abort if their ports are taken
foreach ($pt in 8010, 4010, 3000) { if (-not (Test-PortFree $pt)) { throw "Port $pt is already in use by another process. Stop it or change the port in .env / scripts." } }

$token = ((Get-Content .env | Where-Object { $_ -like 'PYTHON_SERVICE_TOKEN=*' }) -split '=', 2)[1]
$an = Join-Path $root 'apps\analytics'
Start-Svc 'python' 'python' @('-m', 'uvicorn', 'app.main:app', '--port', '8010') $an @{ PYTHON_SERVICE_TOKEN = $token; PYTHONPATH = "$an;$(Join-Path $root 'apps\grading\src')" }
Wait-Http 'http://127.0.0.1:8010/health'

$tsx = Join-Path $root 'node_modules\tsx\dist\cli.mjs'
& node $tsx --env-file-if-exists=.env apps/api/src/db/migrate.ts
Start-Svc 'api' 'node' @($tsx, '--env-file-if-exists=.env', 'apps/api/src/server.ts') $root @{}
Start-Svc 'worker' 'node' @($tsx, '--env-file-if-exists=.env', 'apps/api/src/worker.ts') $root @{}
Wait-Http 'http://127.0.0.1:4010/ready'

$web = Join-Path $root 'apps\web'
if ($Rebuild -or -not (Test-Path (Join-Path $web '.next\BUILD_ID'))) { $env:API_URL = 'http://localhost:4010'; Push-Location $web; npx next build | Out-Null; Pop-Location }
Start-Svc 'web' 'node' @((Join-Path $root 'node_modules\next\dist\bin\next'), 'start', '-p', '3000') $web @{ API_URL = 'http://localhost:4010' }
Wait-Http 'http://127.0.0.1:3000/login'
Set-Content $pidFile $pids
Write-Host "`nEduSphere is up:  web http://localhost:3000   api http://localhost:4010   python http://localhost:8010"
