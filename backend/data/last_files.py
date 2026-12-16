"""A copy of the export files loaded last, so the board comes back after the tool is closed and reopened.

Without it the files lived in memory only: closing the tool emptied the board, and staff had to find
and drop the same export again before they could see where they had left off.

The copy sits in the tool's own data folder on this computer (see store.py) and is replaced whenever new
files are loaded. It holds whatever the export holds, donor names included, exactly like the export file
the person already has on this computer. It is never sent anywhere and never committed.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from . import store

DIR = store.data_dir() / "last-files"
_INDEX = "index.json"


def clear(folder: Path = DIR) -> None:
    shutil.rmtree(folder, ignore_errors=True)


def save(files: list[tuple[str, bytes]], fingerprint: str, folder: Path = DIR) -> None:
    """Replaces the saved copy. The list of names is written last, so a half-written copy is never read back."""
    clear(folder)
    folder.mkdir(parents=True, exist_ok=True)
    store.private(folder, folder=True)
    names = []
    for number, (name, content) in enumerate(files):
        path = folder / f"{number:02d}.dat"  # never the name the file arrived with: that came from outside
        path.write_bytes(content)
        store.private(path)
        names.append(name)
    store.write_json(folder / _INDEX, {"fingerprint": fingerprint, "names": names})


def load(folder: Path = DIR) -> tuple[list[tuple[str, bytes]], str] | None:
    """The files saved last and their fingerprint, or None when there are none (or the copy is incomplete)."""
    try:
        index = json.loads((folder / _INDEX).read_text(encoding="utf-8"))
        names, fingerprint = index["names"], index["fingerprint"]
        if not isinstance(names, list) or not isinstance(fingerprint, str) or not names:
            return None
        return [(str(name), (folder / f"{number:02d}.dat").read_bytes()) for number, name in enumerate(names)], fingerprint
    except (OSError, ValueError, KeyError, TypeError):
        return None
