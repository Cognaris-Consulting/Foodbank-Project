"""Labels staff put on donors, such as "Board contact" or "Call after 5pm".

Kept in one file on this laptop (backend/labels.json), so they survive a refresh and a restart.
The file holds donor IDs and the label words staff chose. It is never committed.
"""

from __future__ import annotations

import json
import re
import threading
from pathlib import Path

from . import store

LABELS_PATH = store.data_dir() / "labels.json"
MAX_LABELS = 30
MAX_LABEL_LENGTH = 30
MAX_DONORS = 100_000
_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
_lock = threading.Lock()
EMPTY = {"all": [], "byDonor": {}}


class BadLabels(ValueError):
    pass


def load(path: Path = LABELS_PATH) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return _checked(value)
    except (OSError, ValueError):
        return {"all": [], "byDonor": {}}


def _clean(label) -> str:
    if not isinstance(label, str):
        raise BadLabels("A label could not be read.")
    text = " ".join(label.split())
    if not 1 <= len(text) <= MAX_LABEL_LENGTH:
        raise BadLabels(f"A label must be 1 to {MAX_LABEL_LENGTH} characters.")
    return text


def _checked(value) -> dict:
    """Returns a clean copy: { all: [label...], byDonor: { donor ID: [label...] } }. Raises BadLabels."""
    if not isinstance(value, dict) or not isinstance(value.get("all"), list) or not isinstance(value.get("byDonor"), dict):
        raise BadLabels("The labels could not be read.")
    every: list[str] = []
    for label in value["all"]:
        text = _clean(label)
        if text.lower() not in (e.lower() for e in every):
            every.append(text)
    if len(every) > MAX_LABELS or len(value["byDonor"]) > MAX_DONORS:
        raise BadLabels(f"There can be at most {MAX_LABELS} labels.")
    by_donor: dict[str, list[str]] = {}
    for cid, labels in value["byDonor"].items():
        if not isinstance(cid, str) or not _ID.match(cid) or not isinstance(labels, list):
            raise BadLabels("A donor's labels could not be read.")
        kept = [text for text in dict.fromkeys(_clean(label) for label in labels) if text in every]
        if kept:
            by_donor[cid] = kept
    return {"all": every, "byDonor": by_donor}


def save(value, path: Path = LABELS_PATH) -> dict:
    cleaned = _checked(value)
    with _lock:
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(cleaned, indent=1), encoding="utf-8")
        temporary.replace(path)
    return cleaned
