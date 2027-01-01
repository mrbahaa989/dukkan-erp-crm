@echo off
chcp 65001 >nul
title Dukkan ERP - One-Click Server + Online HTTPS Link
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo ====================================================
  echo   Node.js 22 is not installed on this computer yet.
  echo   Opening https://nodejs.org to download LTS...
  echo ====================================================
  echo.
  start "" "https://nodejs.org"
  pause
  exit /b 1
)

node scripts\start-shop.mjs
if errorlevel 1 (
  echo.
  echo [!] Dukkan stopped with an error. Read the message above.
  pause
)
