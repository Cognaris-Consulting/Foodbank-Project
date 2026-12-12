#!/bin/sh
# Starts the donor tool's back end on this computer only (Mac or Linux).
cd "$(dirname "$0")" || exit 1
if [ ! -x .venv/bin/python ]; then
  echo "Setting up the back end for the first time. This takes a minute..."
  python3 -m venv .venv && .venv/bin/python -m pip install --quiet -r requirements.txt
fi
exec .venv/bin/python run.py serve
