$root = Split-Path -Parent $PSScriptRoot
$cfg=@{}; Get-Content -LiteralPath (Join-Path $root '.env') | ForEach-Object { if ($_ -match '^([^#=]+)=(.*)$') { $cfg[$matches[1]]=$matches[2] } }
$listener = Get-NetTCPConnection -State Listen -LocalPort ([int]$cfg.APP_PORT) -ErrorAction SilentlyContinue
if ($listener) { $listener | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force } }
$admin=Join-Path $cfg.MYSQL_BIN 'mysqladmin.exe'
& $admin -h 127.0.0.1 -P $cfg.DB_PORT -u root "-p$($cfg.SM_ROOT_PASSWORD)" shutdown
