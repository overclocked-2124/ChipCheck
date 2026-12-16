@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv || exit /b 1
)
python -m pip --python ".venv" install -r requirements.txt || exit /b 1
