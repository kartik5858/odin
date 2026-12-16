@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0start-odin-tunnel.ps1"
if errorlevel 1 pause
