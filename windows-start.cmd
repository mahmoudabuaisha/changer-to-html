@echo off
rem Starts the tool and opens it in the browser. Close this window to stop it.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\start.ps1"
if errorlevel 1 if not defined CI pause
