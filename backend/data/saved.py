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
import threading
from pathlib import Path

from . import store

SETTINGS_PATH = store.data_dir() / "settings.json"
ASSIGNMENTS_PATH = store.data_dir() / "assignments.json"
MAX_SETTINGS_CHARS = 20_000
MAX_ASSIGNMENTS = 100_000
MAX_NAME_LENGTH = 40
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
    """A clean copy. One entry that cannot be used (a donor ID or a name that cannot be read) is left out,
    so it never stops the others from being saved. A map in which every entry is unusable is refused."""
    if not isinstance(value, dict) or len(value) > MAX_ASSIGNMENTS:
        raise BadSaved("The assignments could not be read.")
    cleaned: dict[str, str | None] = {}
    for cid, name in value.items():
        if not store.valid_donor_id(cid):
            continue
        if name is None:
            cleaned[cid] = None  # assigned to nobody on purpose, over what the export says
            continue
        text = " ".join(name.split()) if isinstance(name, str) else ""
        if not text:
            continue
        cleaned[cid] = text[:MAX_NAME_LENGTH]
    if value and not cleaned:
        raise BadSaved("None of the assignments could be read, so the saved ones were kept as they were.")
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


def settings_ever_saved(path: Path = SETTINGS_PATH) -> bool:
    return path.exists()


def assignments_ever_saved(path: Path = ASSIGNMENTS_PATH) -> bool:
    """True once the assignments have been written at least once, even if none are left now."""
    return path.exists()
