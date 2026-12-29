@echo off
setlocal
title Claude sign-in for AgentVerse
rem Signs you in to Claude Code, which AgentVerse uses for everybody who runs on Claude Agent.
rem You sign in on Anthropic's own page in your browser. This file never sees your password.

set "APP=%USERPROFILE%\AgentVerse"
if defined AGENTVERSE_DIR set "APP=%AGENTVERSE_DIR%"
if exist "%~dp0..\scripts\claude.mjs" set "APP=%~dp0.."
set "TOOLS=%LOCALAPPDATA%\AgentVerse-tools"
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\Git\cmd;%LOCALAPPDATA%\Programs\Git\cmd"
if exist "%TOOLS%\git\cmd\git.exe" set "PATH=%TOOLS%\git\cmd;%PATH%"
if exist "%TOOLS%\node\node.exe" set "PATH=%TOOLS%\node;%PATH%"

if not exist "%APP%\scripts\claude.mjs" goto no_app
cd /d "%APP%"

node scripts\claude.mjs auth status >nul 2>nul
if not errorlevel 1 goto signed_in
echo Your browser opens so that you can sign in to Claude.
echo.
node scripts\claude.mjs auth login
node scripts\claude.mjs auth status >nul 2>nul
if errorlevel 1 goto not_yet
:signed_in
echo.
echo You are signed in to Claude. You can close this window and go back to AgentVerse.
pause
exit /b 0

:not_yet
echo.
echo You are not signed in yet. Open this file again to try once more.
pause
exit /b 1

:no_app
echo AgentVerse was not found in %APP%. Open the AgentVerse file first.
pause
exit /b 1
