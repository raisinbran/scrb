@echo off
rem Runs build-win-installer.ps1 without the PowerShell execution-policy block (this process only).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-win-installer.ps1" %*
exit /b %ERRORLEVEL%
