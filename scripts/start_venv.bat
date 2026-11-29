@echo off
REM ============================================================
REM  RM CONTROL - start with the local .venv (ASCII only)
REM ============================================================
cd /d "%~dp0.."

if not exist ".venv\Scripts\python.exe" (
    echo [ERROR] .venv not found.
    echo         Run:  powershell -ExecutionPolicy Bypass -File .\scripts\setup_offline.ps1
    pause
    exit /b 1
)

if not exist "logs" mkdir "logs"

echo ================================================
echo   RM CONTROL starting ...
echo   URL:  http://localhost:8080
echo   Stop: press Ctrl+C in this window
echo ================================================
echo.

".venv\Scripts\python.exe" "backend\app.py"

echo.
echo Service stopped.
pause