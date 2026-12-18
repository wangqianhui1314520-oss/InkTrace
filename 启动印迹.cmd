@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 22.12 or later.
  pause
  exit /b 1
)
node serve.mjs --open
if errorlevel 1 pause

