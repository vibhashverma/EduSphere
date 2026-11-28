<#
  Backup + RESTORE VALIDATION against the project-local PostgreSQL (:5440).
  1) pg_dump (custom format) of "edusphere"  2) restore into a scratch DB  3) compare row counts of EVERY table  4) drop scratch DB.
  Exit code 1 if any table differs. Output is the evidence stored in evidence/assessment-14-deployment/.
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pg = 'C:\Program Files\PostgreSQL\18\bin'
$env:PGPASSWORD = 'edusphere_dev'
$conn = @('-h', 'localhost', '-p', '5440', '-U', 'edusphere')
$dir = Join-Path $root 'backups'; New-Item -ItemType Directory -Force $dir | Out-Null
$file = Join-Path $dir ("edusphere-{0}.dump" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
$scratch = 'edusphere_restore_check'

function Counts($db) {
  $tables = & "$pg\psql.exe" @conn -d $db -tAc "select tablename from pg_tables where schemaname='public' order by 1"
  $out = [ordered]@{}
  foreach ($t in $tables) { $out[$t] = [int](& "$pg\psql.exe" @conn -d $db -tAc "select count(*) from public.`"$t`"") }
  $out
}

"== backup =="
& "$pg\pg_dump.exe" @conn -Fc -f $file edusphere
"dump: $file ($([math]::Round((Get-Item $file).Length / 1KB)) KB) sha256=$((Get-FileHash $file -Algorithm SHA256).Hash.Substring(0,16))..."
$before = Counts 'edusphere'

"== restore into scratch database '$scratch' =="
& "$pg\psql.exe" @conn -d postgres -c "drop database if exists $scratch" | Out-Null
& "$pg\psql.exe" @conn -d postgres -c "create database $scratch" | Out-Null
& "$pg\pg_restore.exe" @conn -d $scratch --no-owner $file
$after = Counts $scratch

"== compare row counts =="
$bad = 0
foreach ($t in $before.Keys) {
  $ok = ($before[$t] -eq $after[$t]); if (-not $ok) { $bad++ }
  "{0,-28} source={1,-6} restored={2,-6} {3}" -f $t, $before[$t], $after[$t], $(if ($ok) { 'OK' } else { 'MISMATCH' })
}
# sample integrity: constraints exist after restore
$fk = & "$pg\psql.exe" @conn -d $scratch -tAc "select count(*) from pg_constraint where contype='f'"
$idx = & "$pg\psql.exe" @conn -d $scratch -tAc "select count(*) from pg_indexes where schemaname='public'"
$trg = & "$pg\psql.exe" @conn -d $scratch -tAc "select count(*) from pg_trigger where not tgisinternal"
"restored objects: foreign keys=$($fk.Trim()) indexes=$($idx.Trim()) triggers=$($trg.Trim())"
& "$pg\psql.exe" @conn -d postgres -c "drop database $scratch" | Out-Null
if ($bad) { "RESULT: FAILED ($bad tables differ)"; exit 1 } else { "RESULT: PASSED - all $($before.Count) tables restored with identical row counts" }
