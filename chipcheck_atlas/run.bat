@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo Run setup.bat first.
    exit /b 1
)
echo Atlas workspace: http://127.0.0.1:8502
.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8502
