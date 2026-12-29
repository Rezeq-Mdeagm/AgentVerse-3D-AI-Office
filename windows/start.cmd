@echo off
setlocal
title AgentVerse
rem Installs what this version needs and starts the office. AgentVerse.cmd calls this after every update.

set "TOOLS=%LOCALAPPDATA%\AgentVerse-tools"
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LOCALAPPDATA%\Programs\Git\cmd"
if exist "%TOOLS%\git\cmd\git.exe" set "PATH=%TOOLS%\git\cmd;%PATH%"
if exist "%TOOLS%\node\node.exe" set "PATH=%TOOLS%\node;%PATH%"
cd /d "%~dp0.."
if errorlevel 1 goto failed
set "LOG=%CD%\agentverse.log"

fc /b package-lock.json node_modules\.agentverse-lock >nul 2>nul
if not errorlevel 1 goto packages_ok
echo Installing the packages, about 1 GB the first time. This can take several minutes.
call npm install --no-fund --no-audit
if errorlevel 1 goto failed
rem npm rewrites its list on some computers. The one that came with this version counts.
git checkout --quiet -- package-lock.json >nul 2>nul
copy /y package-lock.json node_modules\.agentverse-lock >nul
:packages_ok

echo.
echo Starting AgentVerse. Your browser opens at http://localhost:4300 when it is ready.
echo Keep this window open. Closing it stops the office.
echo.
start "" /b powershell -NoProfile -Command "for($i=0;$i -lt 90;$i++){try{Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://127.0.0.1:4300 | Out-Null; Start-Process http://localhost:4300; break}catch{Start-Sleep 2}}"
rem Messages go to a file, because Windows freezes a program that writes to a window where text is selected.
call npm start > "%LOG%" 2>&1
echo.
echo AgentVerse has stopped. Its last messages:
powershell -NoProfile -Command "Get-Content -LiteralPath $env:LOG -Tail 15 -Encoding UTF8"
pause
exit /b 0

:failed
echo.
echo The setup stopped because of the error above.
pause
exit /b 1
