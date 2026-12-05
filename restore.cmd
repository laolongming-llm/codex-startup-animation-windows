@echo off
setlocal
set "PSModulePath="
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Restore
set "installerExit=%errorlevel%"
if not "%installerExit%"=="0" pause
exit /b %installerExit%
