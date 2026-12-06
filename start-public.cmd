@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
 echo Please install Node.js 24 or newer and reopen this window.
 pause
 exit /b 1
)
node build.mjs
if errorlevel 1 exit /b 1
node public-entry.mjs
pause
