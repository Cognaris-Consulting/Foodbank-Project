"""Labels staff put on donors, such as "Board contact" or "Call after 5pm".

Kept in one file on this laptop (backend/labels.json), so they survive a refresh and a restart.
The file holds donor IDs and the label words staff chose. It is never committed.
"""

from __future__ import annotations

import json
import threading
from pathlib import Path

from . import store

LABELS_PATH = store.data_dir() / "labels.json"
MAX_LABELS = 30
MAX_LABEL_LENGTH = 30
MAX_DONORS = 100_000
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
        # One donor whose labels cannot be read is left out, so it never stops everyone else's being saved.
        if not store.valid_donor_id(cid) or not isinstance(labels, list):
            continue
        kept = []
        for label in labels:
            try:
                text = _clean(label)
            except BadLabels:
                continue
            if text in every and text not in kept:
                kept.append(text)
        if kept:
            by_donor[cid] = kept
    return {"all": every, "byDonor": by_donor}


def save(value, path: Path = LABELS_PATH) -> dict:
    cleaned = _checked(value)
    with _lock:
        store.write_json(path, cleaned)
    return cleaned


def ever_saved(path: Path = LABELS_PATH) -> bool:
    """True once the labels have been written at least once, even if there are none now."""
    return path.exists()
