@echo off
setlocal DisableDelayedExpansion
title Toolbelt - installer
rem Opened from inside the .zip, Windows copies only this file to a temporary folder.
if not exist "%~dp0host\install.ps1" goto extract
if not exist "%~dp0extension\manifest.json" goto extract
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0host\install.ps1"
exit /b %errorlevel%

:extract
echo.
echo  First extract the .zip file:
echo  right-click the .zip, choose "Extract All" and
echo  then open INSTALL.cmd inside the extracted folder.
echo.
pause
exit /b 1
