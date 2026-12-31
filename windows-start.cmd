@echo off
rem The only file to open on Windows: updates and installs when needed, then starts the tool in the browser.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\start.ps1" & if errorlevel 1 if not defined CI pause
