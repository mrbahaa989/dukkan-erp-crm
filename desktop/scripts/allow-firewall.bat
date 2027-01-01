@echo off
chcp 65001 >nul
setlocal
set PORT=%1
if "%PORT%"=="" set PORT=3000

echo ==================================================
echo   Dukkan ERP - Windows Firewall LAN Helper
echo   Allows shop phones/tablets/PCs on Private LAN
echo   to connect to TCP port %PORT%
echo ==================================================
echo.

net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Requesting Administrator permission...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%PORT%' -Verb RunAs"
  exit /b
)

netsh advfirewall firewall delete rule name="Dukkan ERP LAN" >nul 2>&1
netsh advfirewall firewall add rule name="Dukkan ERP LAN" dir=in action=allow protocol=TCP localport=%PORT% profile=private,domain
if %errorlevel% equ 0 (
  echo.
  echo [OK] Port %PORT% is now open on Private/Local network only.
  echo You can now open Dukkan ERP from any phone, tablet, or cashier PC on the same Wi-Fi.
  timeout /t 3 >nul
) else (
  echo.
  echo [ERROR] Could not add firewall rule. Please run this file as Administrator.
  pause
)
