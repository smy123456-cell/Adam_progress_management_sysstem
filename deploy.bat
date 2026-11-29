@echo off
REM ============================================================
REM  RM CONTROL - one click deploy (ASCII only)
REM  Requires Python 3.11+ in PATH
REM ============================================================
chcp 65001 >nul
title RM CONTROL Deploy
cd /d "%~dp0"

echo ================================================
echo   RM CONTROL - one click deploy
echo   Folder: %CD%
echo ================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python not found.
    echo.
    echo   Install Python 3.11+ from https://www.python.org/downloads/
    echo   IMPORTANT: tick "Add python.exe to PATH"
    echo   Then close this window and run again.
    echo.
    pause
    exit /b 1
)

echo [1/2] Setup (create .venv and install dependencies)...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\setup_offline.ps1"
if errorlevel 1 (
    echo.
    echo [ERROR] Setup failed. Send the red error lines above.
    pause
    exit /b 1
)

echo.
echo [2/2] Starting service ...
echo   A new window will open. Keep it open.
echo.
start "RM CONTROL" cmd /k ".\scripts\start_venv.bat"

timeout /t 8 /nobreak >nul
start "" http://localhost:8080

echo.
echo ================================================
echo   Done. Browser should open http://localhost:8080
echo   If not, check: logs\console_err.log
echo ================================================
echo.
pause