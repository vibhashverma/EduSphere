<#
  Builds and deploys the three App Service apps (python, api(+worker), web). Reads .localdb/azure-*.{json,txt}; secrets never printed.
  Usage: powershell -File scripts/azure-deploy.ps1 [-Only api|web|py]
#>
param([string]$Only = '')
$ErrorActionPreference = 'Stop'
$az = 'C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd'
$root = Split-Path -Parent $PSScriptRoot; Set-Location $root
$s = Get-Content .localdb\azure-secrets.json | ConvertFrom-Json
$n = Get-Content .localdb\azure-names.json | ConvertFrom-Json
$pgLoc, $pgName = (Get-Content .localdb\azure-pgloc.txt) -split ' '
$rg = 'edusphere-rg'
$webUrl = "https://$($n.web).azurewebsites.net"; $apiUrl = "https://$($n.api).azurewebsites.net"; $pyUrl = "https://$($n.py).azurewebsites.net"
$pw = [uri]::EscapeDataString($s.dbPassword)
$dbUrl = "postgres://edusphere:$pw@$pgName.postgres.database.azure.com:5432/edusphere?sslmode=require"
$stage = Join-Path $root '.localdb\deploy'

function Zip($dir, $zip) { python -c "import zipfile,os,sys; d,z=sys.argv[1:3]; zf=zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED); [zf.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f),d).replace(os.sep,'/')) for r,_,fs in os.walk(d) for f in fs]; zf.close()" $dir $zip }  # forward-slash entries (ZipFile.CreateFromDirectory writes backslashes, which break on Linux)
function Fresh($d) { if (Test-Path $d) { Remove-Item $d -Recurse -Force }; New-Item -ItemType Directory $d | Out-Null }

if (-not $Only -or $Only -eq 'py') {
  Fresh "$stage\py"
  Copy-Item apps\analytics\app "$stage\py\app" -Recurse; Copy-Item apps\grading\src\edusphere_grading "$stage\py\edusphere_grading" -Recurse
  Copy-Item apps\analytics\requirements.txt "$stage\py\requirements.txt"
  python -m pip install -r apps\analytics\requirements.txt --target "$stage\py\.python_packages\lib\site-packages" --platform manylinux2014_x86_64 --python-version 3.12 --implementation cp --only-binary=:all: --upgrade -q
  Get-ChildItem "$stage\py" -Recurse -Directory -Filter __pycache__ | Remove-Item -Recurse -Force
  Zip "$stage\py" "$stage\py.zip"
  & $az webapp config appsettings set -g $rg -n $n.py --settings PYTHON_SERVICE_TOKEN=$($s.pyToken) SCM_DO_BUILD_DURING_DEPLOYMENT=false WEBSITES_PORT=8000 PYTHONPATH=/home/site/wwwroot/.python_packages/lib/site-packages:/home/site/wwwroot -o none
  & $az webapp config set -g $rg -n $n.py --startup-file "python -m uvicorn app.main:app --host 0.0.0.0 --port 8000" --always-on true -o none
  Start-Sleep 60
  & $az webapp deploy -g $rg -n $n.py --src-path "$stage\py.zip" --type zip --async true -o none; Start-Sleep 5; 'python deployed'
}

if (-not $Only -or $Only -eq 'api') {
  Fresh "$stage\api"
  New-Item -ItemType Directory "$stage\api\apps" | Out-Null
  Copy-Item apps\api "$stage\api\apps\api" -Recurse -Exclude node_modules
  Remove-Item "$stage\api\apps\api\tests" -Recurse -Force -ErrorAction SilentlyContinue
  Copy-Item database "$stage\api\database" -Recurse -Exclude diagrams
  New-Item -ItemType Directory "$stage\api\docs" | Out-Null; Copy-Item docs\api "$stage\api\docs\api" -Recurse
  '{ "name": "edusphere-api-deploy", "private": true, "workspaces": ["apps/api"] }' | Set-Content "$stage\api\package.json"
  Push-Location "$stage\api"; npm install --omit=dev --os=linux --cpu=x64 --libc=glibc --no-audit --no-fund | Out-Null; Pop-Location
  Zip "$stage\api" "$stage\api.zip"
  & $az webapp config appsettings set -g $rg -n $n.api --settings NODE_ENV=production PORT=8080 WEBSITES_PORT=8080 RUN_WORKER=1 SCM_DO_BUILD_DURING_DEPLOYMENT=false `
     "DATABASE_URL=$dbUrl" JWT_ACCESS_SECRET=$($s.jwt) PYTHON_SERVICE_URL=$pyUrl PYTHON_SERVICE_TOKEN=$($s.pyToken) PYTHON_TIMEOUT_MS=8000 STORAGE_DIR=/home/storage `
     STORAGE_SIGNING_SECRET=$($s.storage) VIDEO_SIGNING_SECRET=$($s.video) PAYMENT_WEBHOOK_SECRET=$($s.webhook) CORS_ORIGIN=$webUrl PUBLIC_API_URL=$apiUrl -o none
  & $az webapp config set -g $rg -n $n.api --startup-file "node node_modules/tsx/dist/cli.mjs apps/api/src/server.ts" --always-on true -o none
  Start-Sleep 60
  & $az webapp deploy -g $rg -n $n.api --src-path "$stage\api.zip" --type zip --async true -o none; Start-Sleep 5; 'api deployed'
}

if (-not $Only -or $Only -eq 'web') {
  $env:API_URL = $apiUrl
  Push-Location apps\web; npx next build | Out-Null; Pop-Location
  Fresh "$stage\web"
  Copy-Item apps\web\.next\standalone\* "$stage\web" -Recurse -Force
  Copy-Item apps\web\.next\static "$stage\web\apps\web\.next\static" -Recurse -Force
  if (Test-Path apps\web\public) { Copy-Item apps\web\public "$stage\web\apps\web\public" -Recurse -Force }
  Zip "$stage\web" "$stage\web.zip"
  & $az webapp config appsettings set -g $rg -n $n.web --settings NODE_ENV=production PORT=8080 WEBSITES_PORT=8080 HOSTNAME=0.0.0.0 SCM_DO_BUILD_DURING_DEPLOYMENT=false -o none
  & $az webapp config set -g $rg -n $n.web --startup-file "node apps/web/server.js" --always-on true -o none
  Start-Sleep 60
  & $az webapp deploy -g $rg -n $n.web --src-path "$stage\web.zip" --type zip --async true -o none; Start-Sleep 5; 'web deployed'
}
"URLS: web=$webUrl api=$apiUrl py=$pyUrl"
