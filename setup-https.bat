@echo off
setlocal
chcp 65001 >nul
title Remote for Yandex Music - HTTPS setup
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto nonode

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\make-cert.ps1"
if errorlevel 1 goto fail

node tools\enable-https.js
echo.
echo   Done. Restart start.bat, then on the phone:
echo     http://YOUR-PC-IP:8080/ca.cer   - download the certificate
echo     https://YOUR-PC-IP:8443        - install the app
echo.
goto done

:nonode
echo.
echo   Node.js not found. Install LTS from https://nodejs.org.
echo.
goto done

:fail
echo.
echo   Certificate setup failed.
echo.

:done
pause
