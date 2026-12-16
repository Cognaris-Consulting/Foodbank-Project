#!/bin/sh
# Builds the donor tool as a double-click app (Mac or Linux). Run from anywhere:
#     sh packaging/build-app.sh
# Needs Node.js and Python 3.12 or newer, and an internet connection the first time.
# The result is in dist-app/ ("Donor Tool.app" on a Mac).
set -e
cd "$(dirname "$0")/.."

if [ ! -x backend/.venv/bin/python ]; then
  echo "Setting up the back end's Python environment..."
  python3 -m venv backend/.venv
  backend/.venv/bin/python -m pip install --quiet -r backend/requirements.txt
fi
if [ ! -d node_modules ]; then
  echo "Installing the screen's packages..."
  npm ci
fi

echo "1 of 3: building the screen..."
npm run build:app

echo "2 of 3: installing the packaging tools..."
backend/.venv/bin/python -m pip install --quiet -r packaging/requirements-app.txt

echo "3 of 3: building the app (several minutes)..."
backend/.venv/bin/python -m PyInstaller packaging/donor-tool.spec --noconfirm \
  --distpath dist-app --workpath build-app

if [ "$(uname)" = "Darwin" ]; then
  # PyInstaller also leaves a plain folder beside the .app. The .app is the one to use.
  rm -rf "dist-app/Donor Tool"
fi

echo
echo "Done. The app is in: $(pwd)/dist-app"
