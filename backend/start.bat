@echo off
cd /d "%~dp0"
echo Starting SafeMotion AI server...
.\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --reload --reload-dir app --timeout-graceful-shutdown 3
pause