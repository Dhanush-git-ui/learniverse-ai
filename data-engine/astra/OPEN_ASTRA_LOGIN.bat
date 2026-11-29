@echo off
cd /d "%~dp0"
echo Launching Astra Phase 1 Discovery Browser...
".venv\Scripts\python.exe" -u interactive_discovery.py
echo.
echo Finished! You can close this window now.
pause
