@echo off
cd /d "%~dp0"
echo Awasil Dub CLI - installing what is missing. This can take several minutes.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
echo.
if not defined AWASIL_FROM_START pause
