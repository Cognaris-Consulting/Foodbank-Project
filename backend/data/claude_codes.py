"""Random codes that stand in for donors in the de-identified file for Claude.

Each donor gets a random code the first time, and keeps it: the mapping is saved in one file on this
laptop (backend/claude-codes.json), so the same donor has the same code every week and Claude's
output can be matched back. The code is random, not worked out from the donor ID, so it cannot be reversed.
The file is the key to the codes: it never leaves the laptop and is never committed.
"""

from __future__ import annotations

import json
import secrets
import threading
from pathlib import Path

from . import store

CODES_PATH = store.data_dir() / "claude-codes.json"
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O or 1/I, so codes are easy to read aloud
_lock = threading.Lock()


def _new_code(taken: set[str]) -> str:
    while True:
        code = "D-" + "".join(secrets.choice(_ALPHABET) for _ in range(6))
        if code not in taken:
            return code


def codes_for(donor_ids: list[str], path: Path = CODES_PATH) -> dict[str, str]:
    """Returns {donor ID: code} for these donors, creating and saving codes for any new ones."""
    with _lock:
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(saved, dict):
                saved = {}
        except (OSError, ValueError):
            saved = {}
        taken = set(saved.values())
        added = False
        for cid in donor_ids:
            if cid not in saved:
                saved[cid] = _new_code(taken)
                taken.add(saved[cid])
                added = True
        if added:
            temporary = path.with_suffix(".tmp")
            temporary.write_text(json.dumps(saved, indent=1), encoding="utf-8")
            temporary.replace(path)
        return {cid: saved[cid] for cid in donor_ids}
