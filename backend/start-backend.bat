@echo off
rem Starts the donor tool's back end on this computer only. Double-click it, or run it from a terminal.
rem First run: it sets up its own Python environment (needs Python 3.12 or newer and an internet connection once).
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Setting up the back end for the first time. This takes a minute...
  py -3 -m venv .venv || python -m venv .venv
  ".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt || (
    echo Setup did not finish. Check the internet connection and that Python 3.12 or newer is installed, then run this again.
    rmdir /s /q .venv
    pause
    exit /b 1
  )
)
".venv\Scripts\python.exe" run.py serve
pause
