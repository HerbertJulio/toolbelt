@echo off
setlocal DisableDelayedExpansion
title Toolbelt - uninstall
if not exist "%~dp0host\uninstall.ps1" goto simple
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0host\uninstall.ps1"
if errorlevel 10 goto delete
echo.
pause
exit /b

:delete
rem The folder can only go after this file ends: "(goto)" ends the script before rd runs.
set "folder=%~dp0"
set "folder=%folder:~0,-1%"
echo.
echo  The program folder will be deleted when you press a key.
pause >nul
cd /d "%TEMP%"
(goto) 2>nul & rd /s /q "%folder%"

:simple
reg delete "HKCU\Software\Google\Chrome\NativeMessagingHosts\app.toolbelt.bridge" /f /reg:32
echo Bridge removed. In chrome://extensions, also remove the Toolbelt extension.
pause
