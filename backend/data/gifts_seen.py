"""Which gifts the tool has already seen, so the next export can show what is new since the last one.

One small file in the tool's data folder (gifts-seen.json), in the same style as saved.py:

    {"imports": ["2026-12-14", "2026-12-15"],          the days real export files were loaded, oldest first
     "seen":    {"<gift key>": "2026-12-14", ...}}     each money gift's key and the day it was first seen

A gift key is the export's gift ID when the row has one, otherwise donor ID + gift date + amount
(see gift_key). No names, amounts beyond that key, notes or anything else is kept. The sample never
touches this file: only real export files loaded with /analyze do.
"""

from __future__ import annotations

import json
import threading
from pathlib import Path

from . import store

PATH = store.data_dir() / "gifts-seen.json"
# Import days kept (only the last two are used; a few more help when checking by hand).
MAX_IMPORTS = 30
_lock = threading.Lock()


def gift_key(g: dict) -> str:
    """The export's gift ID, or donor ID|date|amount for a row without one (the reader numbers those rows itself,
    and those numbers change from one export to the next)."""
    gift_id = str(g.get("gift_id") or "")
    if gift_id and not gift_id.startswith("row-"):
        return gift_id
    return f'{g["constituent_id"]}|{g["gift_date"]}|{g["amount"]:.2f}'


def load(path: Path = PATH) -> dict:
    """{"imports": [...], "seen": {...}}; both empty before the first import (or if the file cannot be read)."""
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        value = None
    if not isinstance(value, dict):
        return {"imports": [], "seen": {}}
    imports = [d for d in value.get("imports", []) if isinstance(d, str)] if isinstance(value.get("imports"), list) else []
    seen = value.get("seen") if isinstance(value.get("seen"), dict) else {}
    return {"imports": imports, "seen": {str(k): v for k, v in seen.items() if isinstance(v, str)}}


def record(keys: list[str], today: str, path: Path = PATH) -> dict:
    """Notes an import made today: every key not seen before is marked first seen today. Returns the new store.
    Loading files twice on one day counts as one import day."""
    with _lock:
        held = load(path)
        if not held["imports"] or held["imports"][-1] != today:
            held["imports"] = (held["imports"] + [today])[-MAX_IMPORTS:]
        for key in keys:
            held["seen"].setdefault(key, today)
        store.write_json(path, held)
    return held


def ever_saved(path: Path = PATH) -> bool:
    return path.exists()
