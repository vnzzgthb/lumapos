@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title LumaPOS - Manajer 1-Pintu
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0lumapos.ps1" %*
set "EXIT_CODE=%errorlevel%"
if "%~1"=="" (
    if not "%EXIT_CODE%"=="0" pause
) else (
    if not "%EXIT_CODE%"=="0" exit /b %EXIT_CODE%
)
exit /b 0
