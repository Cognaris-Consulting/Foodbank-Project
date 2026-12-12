#!/bin/sh
# Starts the donor engine on this computer only (Mac or Linux).
cd "$(dirname "$0")" || exit 1
if [ ! -x .venv/bin/python ]; then
  echo "Setting up the engine for the first time. This takes a minute..."
  python3 -m venv .venv && .venv/bin/python -m pip install --quiet -r requirements.txt
fi
exec .venv/bin/python -m mcfb_engine serve
