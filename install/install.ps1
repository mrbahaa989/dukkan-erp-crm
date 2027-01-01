# Dukkan ERP - one-click Windows installer / updater. Keep this file ASCII (Windows PowerShell 5.1).
param(
  [int]$Port = 3000,
  [string]$BackupDir = '',      # second copy of backups, e.g. D:\DukkanBackup
  [switch]$LocalOnly,           # this computer only, no phones/tablets on the shop network
  [string]$PublicUrl = '',      # https://shop1.example.com  (for reps outside the shop)
  [string]$TunnelToken = ''     # Cloudflare tunnel token for that address
)
$ErrorActionPreference = 'Stop'
$task = 'DukkanERP'
$src  = Split-Path -Parent $PSScriptRoot
$root = Join-Path $env:ProgramFiles 'DukkanERP'
$app  = Join-Path $root 'app'
$node = Join-Path $root 'runtime\node.exe'
$home_ = Join-Path $env:ProgramData 'DukkanERP'
$data = Join-Path $home_ 'data'
$logs = Join-Path $home_ 'logs'
$cfg  = Join-Path $home_ 'config.env'

$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  $a = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Port $Port"
  if ($BackupDir) { $a += " -BackupDir `"$BackupDir`"" }
  if ($LocalOnly) { $a += ' -LocalOnly' }
  if ($PublicUrl) { $a += " -PublicUrl `"$PublicUrl`"" }
  if ($TunnelToken) { $a += " -TunnelToken `"$TunnelToken`"" }
  Start-Process powershell -Verb RunAs -ArgumentList $a
  exit
}

function Test-NodeOk($exe) {
  if (-not (Test-Path $exe)) { return $false }
  $v = [version]((& $exe -v).TrimStart('v'))
  return ($v -ge [version]'22.13.0')
}

try {
  Write-Host '[1/6] Stopping previous version...'
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $task; Start-Sleep 4 }
  if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $Port is in use. Close the old Dukkan window (START-DUKKAN) or use -Port."
  }

  Write-Host '[2/6] Preparing Node.js runtime...'
  New-Item -ItemType Directory -Force -Path (Split-Path $node), $data, $logs | Out-Null
  if (-not (Test-NodeOk $node)) {
    $bundled = Join-Path $src 'runtime\node.exe'
    if (Test-NodeOk $bundled) { Copy-Item $bundled $node -Force }
    else {
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $base = 'https://nodejs.org/dist/latest-v22.x'
      $sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
      $line = ($sums -split "`n") | Where-Object { $_ -match '\swin-x64/node\.exe$' } | Select-Object -First 1
      if (-not $line) { throw 'Could not read the Node.js checksum list.' }
      Invoke-WebRequest "$base/win-x64/node.exe" -OutFile "$node.tmp" -UseBasicParsing
      if ((Get-FileHash "$node.tmp" -Algorithm SHA256).Hash -ne ($line -split '\s+')[0]) { throw 'Node.js checksum mismatch.' }
      Move-Item "$node.tmp" $node -Force
    }
  }

  Write-Host '[3/6] Protecting and migrating shop data...'
  $hasData = (Test-Path "$data\dukkan.db") -or (Test-Path "$data\dukkan.json")
  if ($hasData) {
    Copy-Item $data (Join-Path $home_ ('pre-update-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))) -Recurse
  } elseif ((Test-Path "$src\data\dukkan.db") -or (Test-Path "$src\data\dukkan.json")) {
    Copy-Item "$src\data\*" $data -Recurse -Force
    Write-Host "      Existing data imported from $src\data"
  }

  Write-Host '[4/6] Copying program files...'
  if (Test-Path "$app.old") { Remove-Item "$app.old" -Recurse -Force }
  if (Test-Path $app) { Rename-Item $app 'app.old' }
  New-Item -ItemType Directory -Force -Path $app | Out-Null
  foreach ($item in 'server.js', 'package.json', 'firebase-applet-config.json', 'src', 'public', 'scripts') {
    Copy-Item (Join-Path $src $item) $app -Recurse -Force
  }

  # Settings order: command line, then shop.txt next to the installer, then the previous install.
  $shopFile = Join-Path $src 'shop.txt'
  $fleetUrl = ''; $fleetToken = ''
  foreach ($file in $shopFile, $cfg) {
    if (-not (Test-Path $file)) { continue }
    foreach ($line in Get-Content $file -Encoding UTF8) {
      if ($line -notmatch '^\s*([A-Z_]+)\s*=\s*(.+?)\s*$') { continue }
      $k = $Matches[1]; $v = $Matches[2]
      if ($k -eq 'FLEET_URL' -and -not $fleetUrl) { $fleetUrl = $v }
      if ($k -eq 'FLEET_TOKEN' -and -not $fleetToken) { $fleetToken = $v }
      if ($k -eq 'PUBLIC_URL' -and -not $PublicUrl) { $PublicUrl = $v }
      if ($k -eq 'TUNNEL_TOKEN' -and -not $TunnelToken) { $TunnelToken = $v }
      if (($k -eq 'BACKUP_DIR' -or $k -eq 'BACKUP_MIRROR_DIR') -and -not $BackupDir) { $BackupDir = $v }
    }
  }
  $PublicUrl = $PublicUrl.TrimEnd('/')
  if ($PublicUrl -and $PublicUrl -notmatch '^https://[A-Za-z0-9.-]+$') { throw 'PUBLIC_URL must look like https://shop1.example.com' }
  $apk = Join-Path $home_ 'dukkan-rep.apk'
  if (Test-Path (Join-Path $src 'dukkan-rep.apk')) { Copy-Item (Join-Path $src 'dukkan-rep.apk') $apk -Force }
  if ($BackupDir -and (Split-Path $BackupDir -Leaf) -ne 'DukkanBackup') { $BackupDir = Join-Path $BackupDir 'DukkanBackup' }
  $hostAddr = if ($LocalOnly) { '127.0.0.1' } else { '0.0.0.0' }
  @("NODE_ENV=production", "PORT=$Port", "HOST=$hostAddr", "DATA_DIR=$data", "LOG_DIR=$logs", "BACKUP_MIRROR_DIR=$BackupDir", "PUBLIC_URL=$PublicUrl", "TRUST_PROXY=$(if ($PublicUrl) { 'loopback' })", "REP_APK_FILE=$apk", "FLEET_URL=$fleetUrl", "FLEET_TOKEN=$fleetToken") |
    Set-Content $cfg -Encoding UTF8

  # Data holds password hashes and customers: only Administrators, SYSTEM and the service may read it.
  icacls $home_ /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' | Out-Null
  icacls $data /grant '*S-1-5-19:(OI)(CI)M' /T /Q | Out-Null
  icacls $logs /grant '*S-1-5-19:(OI)(CI)M' /T /Q | Out-Null
  if ($BackupDir) {
    # Backups hold password hashes: keep them in our own folder that other users cannot read.
    New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
    icacls $BackupDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' /Q | Out-Null
  }

  Write-Host '[5/6] Registering auto-start service and firewall rule...'
  $action = New-ScheduledTaskAction -Execute $node -Argument "scripts\service.mjs `"$cfg`"" -WorkingDirectory $app
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCAL SERVICE' -LogonType ServiceAccount
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Get-NetFirewallRule -DisplayName 'Dukkan ERP' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  if (-not $LocalOnly) {
    New-NetFirewallRule -DisplayName 'Dukkan ERP' -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -Action Allow | Out-Null
  }
  # The old per-user auto-start would fight the service for the same port.
  Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Dukkan-ERP.lnk') -ErrorAction SilentlyContinue

  Write-Host '[6/6] Starting and checking...'
  Start-ScheduledTask -TaskName $task
  $ok = $false
  foreach ($i in 1..40) {
    Start-Sleep 1
    try { if ((Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 2).ok) { $ok = $true; break } } catch { }
  }
  if (-not $ok) {
    Stop-ScheduledTask -TaskName $task
    if (Test-Path "$app.old") {
      Start-Sleep 4
      Remove-Item $app -Recurse -Force
      Rename-Item "$app.old" 'app'
      Start-ScheduledTask -TaskName $task
      Write-Host 'Previous program version restored.'
    }
    throw "Server did not start. See $logs\server.log"
  }
  if ($TunnelToken) {
    Write-Host '      Setting up the internet address (Cloudflare Tunnel)...'
    $find = { @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
    $cf = & $find
    if (-not $cf) {
      winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
      $cf = & $find
    }
    if (-not $cf) { throw 'cloudflared could not be installed. The shop works locally; install it and run again.' }
    if (Get-Service cloudflared -ErrorAction SilentlyContinue) { & $cf service uninstall; Start-Sleep 3 }
    & $cf service install $TunnelToken
    if ($LASTEXITCODE -ne 0) { throw 'Tunnel setup failed. Check the token. The shop works locally.' }
  }
  if ($PublicUrl) {
    $online = $false
    foreach ($i in 1..15) {
      Start-Sleep 2
      try { if ((Invoke-RestMethod "$PublicUrl/health" -TimeoutSec 5).ok) { $online = $true; break } } catch { }
    }
    if ($online) { Write-Host "      Internet address works: $PublicUrl" -ForegroundColor Green }
    else { Write-Host "      WARNING: $PublicUrl does not answer yet. In Cloudflare, route it to http://localhost:$Port" -ForegroundColor Yellow }
  }
  # shop.txt holds the tunnel token; do not leave it lying on the shop computer.
  if ($TunnelToken -and (Test-Path $shopFile)) { Remove-Item $shopFile -Force }
  "[InternetShortcut]`r`nURL=http://localhost:$Port/" | Set-Content (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Dukkan ERP.url') -Encoding ASCII
  Write-Host "DONE. Open http://localhost:$Port and create the owner password NOW." -ForegroundColor Green
  Start-Process "http://localhost:$Port/"
} catch {
  Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Start-ScheduledTask -TaskName $task }
}
Read-Host 'Press Enter to close'
