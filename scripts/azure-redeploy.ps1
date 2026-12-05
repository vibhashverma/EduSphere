# Re-uploads the already-built zips (.localdb/deploy/*.zip) one app at a time, synchronously, then health-checks.
param([string[]]$Apps = @('api','web'))
$az = 'C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd'
$root = Split-Path -Parent $PSScriptRoot
$n = Get-Content "$root\.localdb\azure-names.json" | ConvertFrom-Json
foreach ($k in $Apps) {
  "deploying $k $(Get-Date -Format HH:mm:ss)"
  & $az webapp deploy -g edusphere-rg -n $n.$k --src-path "$root\.localdb\deploy\$k.zip" --type zip --timeout 600000 2>&1 | Select-Object -Last 3
  Start-Sleep 30
}
foreach ($u in "https://$($n.py).azurewebsites.net/health", "https://$($n.api).azurewebsites.net/ready", "https://$($n.web).azurewebsites.net/login") {
  try { $x = Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 100; "$u -> $($x.StatusCode)" } catch { "$u -> $($_.Exception.Message)" }
}
"REDEPLOY DONE"
