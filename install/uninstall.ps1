# Removes the program. Shop data in %ProgramData%\DukkanERP is KEPT.
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""; exit
}
if (Select-String -Path "$env:ProgramData\DukkanERP\config.env" -Pattern '^PUBLIC_URL=https' -Quiet -ErrorAction SilentlyContinue) {
  if (Get-Service cloudflared -ErrorAction SilentlyContinue) { & (Get-CimInstance Win32_Service -Filter "Name='cloudflared'").PathName.Split('"')[1] service uninstall }
}
Stop-ScheduledTask -TaskName DukkanERP -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName DukkanERP -Confirm:$false -ErrorAction SilentlyContinue
Start-Sleep 4
Get-NetFirewallRule -DisplayName 'Dukkan ERP' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Remove-Item (Join-Path $env:ProgramFiles 'DukkanERP') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Dukkan ERP.url') -ErrorAction SilentlyContinue
Write-Host "Removed. Data kept in $env:ProgramData\DukkanERP"
Read-Host 'Press Enter to close'
