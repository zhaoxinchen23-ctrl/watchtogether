@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
 echo Please install Node.js 24 or newer and reopen this window.
 pause
 exit /b 1
)
node stop-public.mjs
pause
