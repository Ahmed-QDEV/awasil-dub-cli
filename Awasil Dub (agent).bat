@echo off
cd /d "%~dp0"
if not exist "node_modules\chalk" goto setup
where node >nul 2>nul
if errorlevel 1 goto setup
goto run
:setup
echo First start: installing what is missing. This can take several minutes ...
set AWASIL_FROM_START=1
call "%~dp0Install.bat"
:run
where node >nul 2>nul
if errorlevel 1 goto closeandretry
if not exist "node_modules\chalk" goto failed
node bin\dub-cli.js --agent
echo.
pause
goto :eof
:closeandretry
echo.
echo Node.js was just installed. Close this window and open Awasil Dub again.
pause
goto :eof
:failed
echo.
echo The installation did not finish (see the lines above). Fix that, then open Awasil Dub again.
pause
