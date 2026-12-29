@echo off
setlocal
title AgentVerse
rem Sets up AgentVerse the first time and starts it every time.
rem If Git or Node.js is missing, it downloads them from their official sites into the TOOLS folder
rem below and checks the files. They are used only by this file; nothing else on the PC changes.

set "REPO=https://github.com/Rezeq-Mdeagm/AgentVerse-3D-AI-Office.git"
set "APP=%USERPROFILE%\AgentVerse"
set "TOOLS=%LOCALAPPDATA%\AgentVerse-tools"
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LOCALAPPDATA%\Programs\Git\cmd"
if exist "%TOOLS%\git\cmd\git.exe" set "PATH=%TOOLS%\git\cmd;%PATH%"
if exist "%TOOLS%\node\node.exe" set "PATH=%TOOLS%\node;%PATH%"
set "PS_START=$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; $t=$env:TOOLS; New-Item -ItemType Directory -Force $t | Out-Null;"
set "PS_CHECK=if((Get-FileHash $z -Algorithm SHA256).Hash -ne $h){throw 'The downloaded file is damaged.'};"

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
rem Messages go to a file, because Windows freezes a program that writes to a window where text is selected.
call npm start > "%APP%\agentverse.log" 2>&1
echo.
echo AgentVerse has stopped. Its last messages:
powershell -NoProfile -Command "Get-Content -LiteralPath (Join-Path $env:APP 'agentverse.log') -Tail 15 -Encoding UTF8"
pause
exit /b 0

:node_check
where node >nul 2>nul
if errorlevel 1 exit /b 1
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)"
exit /b %errorlevel%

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

:failed
echo.
echo The setup stopped because of the error above. Send a picture of this window to Claude.
pause
exit /b 1
