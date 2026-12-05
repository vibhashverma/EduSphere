<#
  Provisions EduSphere on Azure (App Service B1 Linux + PostgreSQL Flexible Server B1ms) in Central India.
  Secrets are generated locally into .localdb/azure-secrets.json (git-ignored) and never printed.
  Usage: powershell -File scripts/azure-provision.ps1
#>
$ErrorActionPreference = 'Stop'
$az = 'C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd'
$root = Split-Path -Parent $PSScriptRoot
$secretsFile = Join-Path $root '.localdb\azure-secrets.json'
$rg = 'edusphere-rg'; $loc = 'centralindia'
function Rand($n) { -join ((48..57) + (97..122) | Get-Random -Count $n | ForEach-Object { [char]$_ }) }
if (Test-Path $secretsFile) { $s = Get-Content $secretsFile | ConvertFrom-Json } else {
  $s = [pscustomobject]@{ suffix = (Rand 5); dbPassword = ((Rand 20) + 'A1!'); jwt = (Rand 48); pyToken = (Rand 32); storage = (Rand 32); video = (Rand 32); webhook = (Rand 32) }
  $s | ConvertTo-Json | Set-Content $secretsFile
}
$sfx = $s.suffix
$names = @{ pg = "edusphere-pg-$sfx"; plan = 'edusphere-plan'; web = "edusphere-web-$sfx"; api = "edusphere-api-$sfx"; py = "edusphere-py-$sfx" }
$names | ConvertTo-Json | Set-Content (Join-Path $root '.localdb\azure-names.json')

& $az group create -n $rg -l $loc -o none; "resource group ok"
& $az postgres flexible-server create -g $rg -n $names.pg -l $loc --tier Burstable --sku-name Standard_B1ms --storage-size 32 --version 16 `
   --admin-user edusphere --admin-password $s.dbPassword --public-access 0.0.0.0 --yes -o none; "postgres ok"
& $az postgres flexible-server db create -g $rg -s $names.pg -d edusphere -o none; "database ok"
& $az appservice plan create -g $rg -n $names.plan -l $loc --is-linux --sku B1 -o none; "plan ok"
& $az webapp create -g $rg -p $names.plan -n $names.api --runtime "NODE:22-lts" -o none; "api app ok"
& $az webapp create -g $rg -p $names.plan -n $names.web --runtime "NODE:22-lts" -o none; "web app ok"
& $az webapp create -g $rg -p $names.plan -n $names.py --runtime "PYTHON:3.12" -o none; "python app ok"
"PROVISIONED"
