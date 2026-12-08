$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $root '.env'
if (-not (Test-Path -LiteralPath $envPath)) { & (Join-Path $root 'setup.bat'); if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
$cfg = @{}
Get-Content -LiteralPath $envPath | ForEach-Object { if ($_ -match '^([^#=]+)=(.*)$') { $cfg[$matches[1]] = $matches[2] } }
$mysqlAdmin = Join-Path $cfg.MYSQL_BIN 'mysqladmin.exe'
$mysqld = Join-Path $cfg.MYSQL_BIN 'mysqld.exe'
$myIni = Join-Path $env:LOCALAPPDATA 'SMBilling\my.ini'
& $mysqlAdmin -h 127.0.0.1 -P $cfg.DB_PORT ping --silent 2>$null
if ($LASTEXITCODE -ne 0) {
  Start-Process -FilePath $mysqld -ArgumentList "--defaults-file=$myIni" -WorkingDirectory $root -WindowStyle Hidden
  $ready = $false
  for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; & $mysqlAdmin -h 127.0.0.1 -P $cfg.DB_PORT ping --silent 2>$null; if ($LASTEXITCODE -eq 0) { $ready=$true; break } }
  if (-not $ready) { [System.Windows.Forms.MessageBox]::Show('Private MySQL could not start. See mysql-error.log in AppData\Local\SMBilling.','SM Billing'); exit 1 }
}
$existing = Get-NetTCPConnection -State Listen -LocalPort ([int]$cfg.APP_PORT) -ErrorAction SilentlyContinue
if (-not $existing) { Start-Process -FilePath (Get-Command node).Source -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden }
Start-Sleep -Seconds 1
Start-Process "http://127.0.0.1:$($cfg.APP_PORT)"
