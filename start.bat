@echo off
setlocal
chcp 65001 >nul
title Remote for Yandex Music
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto nonode

node tools\launch.js
goto done

:nonode
echo.
echo   Node.js not found.
echo   Install LTS from https://nodejs.org and run this file again.
echo.

:done
echo.
pause
