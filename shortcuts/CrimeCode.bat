@echo off
REM CrimeCode launcher. Starts the installed desktop app.
REM The Start Menu and desktop shortcuts use CrimeCode.vbs instead.
start "" "%~dp0..\electron\electron.exe" "%~dp0..\desktop-pkg"
