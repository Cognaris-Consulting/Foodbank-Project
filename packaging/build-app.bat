@echo off
rem Builds the donor tool as a double-click app on Windows. Run it from anywhere:
rem     packaging\build-app.bat
rem Needs Node.js and Python 3.12 or newer, and an internet connection the first time.
rem The result is the folder dist-app\Donor Tool (start "Donor Tool.exe" inside it).
rem
rem NOT YET TESTED: this script has never been run. It was written on a Mac, where only
rem build-app.sh could be tried. Expect to fix something the first time it runs on Windows.
setlocal
cd /d "%~dp0.."

if not exist backend\.venv\Scripts\python.exe (
  echo Setting up the back ends Python environment...
  py -3 -m venv backend\.venv || exit /b 1
  backend\.venv\Scripts\python -m pip install --quiet -r backend\requirements.txt || exit /b 1
)
if not exist node_modules (
  echo Installing the screens packages...
  call npm ci || exit /b 1
)

echo 1 of 3: building the screen...
call npm run build:app || exit /b 1

echo 2 of 3: installing the packaging tools...
backend\.venv\Scripts\python -m pip install --quiet -r packaging\requirements-app.txt || exit /b 1

echo 3 of 3: building the app (several minutes)...
backend\.venv\Scripts\python -m PyInstaller packaging\donor-tool.spec --noconfirm --distpath dist-app --workpath build-app || exit /b 1

echo.
echo Done. The app is in: %cd%\dist-app\Donor Tool
