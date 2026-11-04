@echo off
rem fckBlue console entry. Forwards to the PowerShell TUI, which applies
rem flags against the running app or draws the control panel.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0fckBlue-cli.ps1" %*
exit /b %ERRORLEVEL%
