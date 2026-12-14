@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1" %*
set "MACHINEIOT_EXIT=%ERRORLEVEL%"
if not "%MACHINEIOT_EXIT%"=="0" pause
exit /b %MACHINEIOT_EXIT%
