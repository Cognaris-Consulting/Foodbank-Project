"""The settings and the assignments, kept in two files on this computer so they survive a restart.

Before this, both lived only in the browser's own storage, which belongs to one browser at one address:
another browser, a cleared history or a new copy of the tool started from the defaults again.

    settings.json      the screen's settings, as the screen sends them (sliders, the list date, the order)
    assignments.json   { donor ID: staff name } for donors assigned inside the tool

Neither file is read by any export. Assignments hold staff names typed in the tool, so they are kept
apart from the activity log and the labels on purpose and never reach the file for Claude.
"""

from __future__ import annotations

import json
import re
import threading
from pathlib import Path

from . import store

SETTINGS_PATH = store.data_dir() / "settings.json"
ASSIGNMENTS_PATH = store.data_dir() / "assignments.json"
MAX_SETTINGS_CHARS = 20_000
MAX_ASSIGNMENTS = 100_000
MAX_NAME_LENGTH = 40
_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
_lock = threading.Lock()


class BadSaved(ValueError):
    pass


def _read(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def load_settings(path: Path = SETTINGS_PATH) -> dict | None:
    """The settings saved last, or None when nothing has been saved yet (the screen then uses its defaults)."""
    value = _read(path)
    return value if isinstance(value, dict) and value else None


def save_settings(value, path: Path = SETTINGS_PATH) -> dict:
    """Keeps the settings as sent. The ranking checks every value again each time it uses them."""
    if not isinstance(value, dict):
        raise BadSaved("The settings could not be read.")
    try:
        text = json.dumps(value, allow_nan=False)
    except (TypeError, ValueError):
        raise BadSaved("The settings could not be read.") from None
    if len(text) > MAX_SETTINGS_CHARS:
        raise BadSaved("The settings are too large to save.")
    with _lock:
        store.write_json(path, value)
    return value


def _checked_assignments(value) -> dict:
    if not isinstance(value, dict) or len(value) > MAX_ASSIGNMENTS:
        raise BadSaved("The assignments could not be read.")
    cleaned: dict[str, str | None] = {}
    for cid, name in value.items():
        if not isinstance(cid, str) or not _ID.match(cid):
            raise BadSaved("A donor ID in the assignments is not valid.")
        if name is None:
            cleaned[cid] = None  # assigned to nobody on purpose, over what the export says
            continue
        text = " ".join(name.split()) if isinstance(name, str) else ""
        if not 1 <= len(text) <= MAX_NAME_LENGTH:
            raise BadSaved(f"A name must be 1 to {MAX_NAME_LENGTH} characters.")
        cleaned[cid] = text
    return cleaned


def load_assignments(path: Path = ASSIGNMENTS_PATH) -> dict:
    try:
        return _checked_assignments(_read(path))
    except BadSaved:
        return {}


def save_assignments(value, path: Path = ASSIGNMENTS_PATH) -> dict:
    cleaned = _checked_assignments(value)
    with _lock:
        store.write_json(path, cleaned)
    return cleaned
