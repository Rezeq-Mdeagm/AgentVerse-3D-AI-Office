@echo off
setlocal
title AgentVerse
rem Sets up AgentVerse the first time, brings the latest version every time, and starts it.
rem If Git or Node.js is missing, it downloads them from their official sites into the TOOLS folder
rem below and checks the files. They are used only by AgentVerse; nothing else on the PC changes.

set "REPO=https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office.git"
set "APP=%USERPROFILE%\AgentVerse"
if defined AGENTVERSE_DIR set "APP=%AGENTVERSE_DIR%"
set "TOOLS=%LOCALAPPDATA%\AgentVerse-tools"
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LOCALAPPDATA%\Programs\Git\cmd"
if exist "%TOOLS%\git\cmd\git.exe" set "PATH=%TOOLS%\git\cmd;%PATH%"
if exist "%TOOLS%\node\node.exe" set "PATH=%TOOLS%\node;%PATH%"
set "PS_START=$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; $t=$env:TOOLS; New-Item -ItemType Directory -Force $t | Out-Null;"
set "PS_CHECK=if((Get-FileHash $z -Algorithm SHA256).Hash -ne $h){throw 'The downloaded file is damaged.'};"

rem Asked by its number, because Windows needs two seconds to find out that the name localhost means this one.
powershell -NoProfile -Command "try{Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://127.0.0.1:4300/api/health | Out-Null; exit 0}catch{exit 1}"
if not errorlevel 1 goto running

where git >nul 2>nul
if not errorlevel 1 goto git_ok
echo Downloading Git, about 40 MB.
powershell -NoProfile -Command "%PS_START% $r=Invoke-RestMethod https://api.github.com/repos/git-for-windows/git/releases/latest; $a=$r.assets | Where-Object {$_.name -match '^MinGit-[0-9.]+-64-bit\.zip$'} | Select-Object -First 1; if(-not $a.digest){throw 'No Git download found.'}; $h=$a.digest -replace '^sha256:',''; $z=Join-Path $t 'git.zip'; Invoke-WebRequest -UseBasicParsing $a.browser_download_url -OutFile $z; %PS_CHECK% Expand-Archive $z (Join-Path $t 'git') -Force; Remove-Item $z"
if errorlevel 1 goto no_git
set "PATH=%TOOLS%\git\cmd;%PATH%"
where git >nul 2>nul
if errorlevel 1 goto no_git
:git_ok

call :node_check
if not errorlevel 1 goto node_ok
echo Downloading Node.js, about 35 MB. Unpacking takes a minute.
powershell -NoProfile -Command "%PS_START% $u='https://nodejs.org/dist/latest-v24.x/'; $m=[regex]::Match((Invoke-WebRequest -UseBasicParsing ($u+'SHASUMS256.txt')).Content,'([0-9a-f]{64})\s+(node-v[0-9.]+-win-x64)\.zip'); if(-not $m.Success){throw 'No Node.js download found.'}; $h=$m.Groups[1].Value; $n=$m.Groups[2].Value; $z=Join-Path $t 'node.zip'; Invoke-WebRequest -UseBasicParsing ($u+$n+'.zip') -OutFile $z; %PS_CHECK% $x=Join-Path $t 'unpack'; Expand-Archive $z $x -Force; $d=Join-Path $t 'node'; if(Test-Path $d){Remove-Item -Recurse -Force $d}; Move-Item (Join-Path $x $n) $d; Remove-Item $z"
if errorlevel 1 goto no_node
set "PATH=%TOOLS%\node;%PATH%"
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
echo Looking for a new version.
rem npm rewrites package-lock.json on some computers. That must not get in the way of an update.
rem The update may replace this very file. Windows reads everything between the brackets before it begins.
(
  git checkout --quiet -- package-lock.json 2>nul
  git pull --ff-only --quiet
  if errorlevel 1 echo There was no update this time, see the lines above. AgentVerse starts as it is.
  if not exist "windows\start.cmd" goto too_old
  call "windows\start.cmd"
  exit /b
)

:node_check
where node >nul 2>nul
if errorlevel 1 exit /b 1
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)"
exit /b %errorlevel%

:running
echo AgentVerse is running already, in another black window. Your browser opens it now.
echo To get the latest version, close that window first. Then open this file again.
start "" http://localhost:4300
pause
exit /b 0

:no_git
echo.
echo Git could not be downloaded, see the error above. You can also install it from https://git-scm.com and open this file again.
pause
exit /b 1

:no_node
echo.
echo Node.js could not be downloaded, see the error above. You can also install it from https://nodejs.org and open this file again.
pause
exit /b 1

:too_old
echo.
echo The new version did not arrive. Check the internet connection and open this file again.
pause
exit /b 1

:failed
echo.
echo The setup stopped because of the error above.
pause
exit /b 1
