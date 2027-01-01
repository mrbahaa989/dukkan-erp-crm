@echo off
chcp 65001 >nul
title Dukkan ERP - Free Permanent Link Setup (No Domain Needed)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js 22 is not installed. Opening https://nodejs.org ...
  start "" "https://nodejs.org"
  pause
  exit /b 1
)

node scripts\setup-tailscale.mjs
if errorlevel 1 (
  echo.
  echo [!] Setup stopped with an error. Read the message above.
  pause
)
