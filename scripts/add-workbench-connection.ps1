param([switch]$WaitForExit)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'SM Billing .env file is missing.' }

if ($WaitForExit) {
  Get-Process MySQLWorkbench -ErrorAction SilentlyContinue | Wait-Process
  Start-Sleep -Milliseconds 700
} elseif (Get-Process MySQLWorkbench -ErrorAction SilentlyContinue) {
  throw 'Close MySQL Workbench before adding the connection.'
}

$cfg = @{}
Get-Content -LiteralPath $envFile | ForEach-Object {
  if ($_ -match '^([^#=]+)=(.*)$') { $cfg[$matches[1]] = $matches[2] }
}

$workbenchDir = Join-Path $env:APPDATA 'MySQL\Workbench'
$connectionFile = Join-Path $workbenchDir 'connections.xml'
New-Item -ItemType Directory -Path $workbenchDir -Force | Out-Null

if (Test-Path -LiteralPath $connectionFile) {
  [xml]$doc = Get-Content -LiteralPath $connectionFile -Raw
  if ($doc.SelectSingleNode("//value[@key='name' and text()='SM Billing']")) { exit 0 }
  Copy-Item -LiteralPath $connectionFile -Destination "$connectionFile.backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
} else {
  [xml]$doc = '<?xml version="1.0"?><data grt_format="2.0"><value type="list" content-type="object" content-struct-name="db.mgmt.Connection"/></data>'
}

$id = [guid]::NewGuid().ToString().ToUpper()
$ptr1 = -join ((1..16) | ForEach-Object { '{0:X}' -f (Get-Random -Maximum 16) })
$ptr2 = -join ((1..16) | ForEach-Object { '{0:X}' -f (Get-Random -Maximum 16) })
$entry = @"
<value type="object" struct-name="db.mgmt.Connection" id="{$id}" struct-checksum="0x96ba47d8">
  <link type="object" struct-name="db.mgmt.Driver" key="driver">com.mysql.rdbms.mysql.driver.native</link>
  <value type="string" key="hostIdentifier">Mysql@127.0.0.1:$($cfg.DB_PORT)</value>
  <value type="int" key="isDefault">0</value>
  <value _ptr_="$ptr1" type="dict" key="modules"/>
  <value _ptr_="$ptr2" type="dict" key="parameterValues">
    <value type="string" key="hostName">127.0.0.1</value>
    <value type="int" key="port">$($cfg.DB_PORT)</value>
    <value type="string" key="schema">sm_billing</value>
    <value type="string" key="userName">sm_billing_app</value>
  </value>
  <value type="string" key="name">SM Billing</value>
</value>
"@

$fragment = $doc.CreateDocumentFragment()
$fragment.InnerXml = $entry
[void]$doc.SelectSingleNode('/data/value').AppendChild($fragment)
$doc.Save($connectionFile)

