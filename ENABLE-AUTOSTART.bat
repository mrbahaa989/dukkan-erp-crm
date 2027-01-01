@echo off
chcp 65001 >nul
title Enable Dukkan ERP Auto-Start
cd /d "%~dp0"

set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "SHORTCUT=%STARTUP_DIR%\Dukkan-ERP.lnk"
set "TARGET=%~dp0START-DUKKAN.bat"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%SHORTCUT%'); $s.TargetPath = '%TARGET%'; $s.WorkingDirectory = '%~dp0'; $s.Save()"

if exist "%SHORTCUT%" (
  echo.
  echo [OK] Auto-start enabled! Dukkan ERP will start automatically whenever Windows starts.
  echo Shortcut: %SHORTCUT%
  echo.
) else (
  echo.
  echo [!] Failed to create startup shortcut.
  echo.
)
pause
