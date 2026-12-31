@echo off
rem Installs everything the tool needs on Windows 10 or 11. Safe to run again.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\install.ps1"
set RESULT=%ERRORLEVEL%
if not defined CI pause
exit /b %RESULT%
