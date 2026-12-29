@echo off
setlocal
title AgentVerse
rem Sets up AgentVerse the first time and starts it every time.
rem Nothing is installed without your OK: Windows asks before Node.js or Git is added.

set "REPO=https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office.git"
set "APP=%USERPROFILE%\AgentVerse"
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LOCALAPPDATA%\Programs\Git\cmd"

where git >nul 2>nul
if not errorlevel 1 goto git_ok
echo Installing Git. Windows may ask for your permission.
winget install --id Git.Git -e --source winget --accept-package-agreements --accept-source-agreements
where git >nul 2>nul
if errorlevel 1 goto no_git
:git_ok

call :node_check
if not errorlevel 1 goto node_ok
echo Installing Node.js. Windows may ask for your permission.
winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements
call :node_check
if errorlevel 1 goto no_node
:node_ok

if exist "%APP%\package.json" goto have_app
echo Downloading AgentVerse to %APP%
git clone "%REPO%" "%APP%"
if errorlevel 1 goto failed
:have_app
cd /d "%APP%"
if errorlevel 1 goto failed

if exist "%APP%\node_modules\.agentverse-ready" goto packages_ok
echo Installing the packages, about 1 GB. This can take several minutes.
call npm install --no-fund --no-audit
if errorlevel 1 goto failed
echo ready> "%APP%\node_modules\.agentverse-ready"
:packages_ok

echo.
echo Starting AgentVerse. Your browser opens at http://localhost:4300 when it is ready.
echo Keep this window open. Closing it stops the office.
echo.
start "" /b powershell -NoProfile -Command "for($i=0;$i -lt 90;$i++){try{Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:4300 | Out-Null; Start-Process http://localhost:4300; break}catch{Start-Sleep 2}}"
call npm start
echo.
echo AgentVerse has stopped.
pause
exit /b 0

:node_check
where node >nul 2>nul
if errorlevel 1 exit /b 1
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)"
exit /b %errorlevel%

:no_git
echo.
echo Git could not be installed. Get it from https://git-scm.com and open this file again.
pause
exit /b 1

:no_node
echo.
echo Node.js 22.12 or newer could not be installed. Get it from https://nodejs.org and open this file again.
pause
exit /b 1

:failed
echo.
echo The setup stopped because of the error above. Send a picture of this window to Claude.
pause
exit /b 1
