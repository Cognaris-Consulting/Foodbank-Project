"""The activity log: every card move and contact, kept in one file on this laptop (backend/activity-log.json).

It holds donor IDs and whatever staff type in the notes box, so it is never committed and never leaves the laptop.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from pathlib import Path

from . import store

LOG_PATH = store.data_dir() / "activity-log.json"
CHANNELS = ("called", "emailed", "mailed")
RESULTS = ("no_answer", "left_voicemail", "spoke")
MAX_NOTES = 2000
MAX_ACTIVITIES = 50_000
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_lock = threading.Lock()


class BadActivity(ValueError):
    pass


def load(path: Path = LOG_PATH) -> list[dict]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, list) else []
    except (OSError, ValueError):
        return []


def _save(activities: list[dict], path: Path) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(activities, indent=1), encoding="utf-8")
    temporary.replace(path)  # the log is never left half-written


def _checked(activity: dict) -> dict:
    """Checks one activity. Returns a clean copy with an id, or raises BadActivity."""
    if not isinstance(activity, dict):
        raise BadActivity("An activity could not be read.")
    cid, date, step = activity.get("constituent_id"), activity.get("date"), activity.get("step")
    channel, result, notes = activity.get("channel"), activity.get("result"), activity.get("notes") or ""
    if not isinstance(cid, str) or not re.match(r"^[A-Za-z0-9_-]{1,40}$", cid):
        raise BadActivity("The donor ID is missing or not valid.")
    if not isinstance(date, str) or not _ISO.match(date):
        raise BadActivity("The date must look like 2026-12-11.")
    if not isinstance(step, str) or not 1 <= len(step.strip()) <= 60:
        raise BadActivity("The step name is missing or too long.")
    if channel is not None and channel not in CHANNELS:
        raise BadActivity("The channel must be called, emailed or mailed.")
    if result is not None and result not in RESULTS:
        raise BadActivity("The result must be no_answer, left_voicemail or spoke.")
    if not isinstance(notes, str) or len(notes) > MAX_NOTES:
        raise BadActivity("The notes are too long.")
    given = activity.get("id")
    return {"id": given if isinstance(given, str) and re.match(r"^[A-Za-z0-9_-]{1,64}$", given) else uuid.uuid4().hex,
            "constituent_id": cid, "date": date, "step": step.strip(), "channel": channel, "result": result, "notes": notes}


def add(activity: dict, path: Path = LOG_PATH) -> dict:
    """Checks one activity and appends it. Returns it with its id."""
    saved = _checked(activity)
    with _lock:
        activities = load(path)
        if len(activities) >= MAX_ACTIVITIES:
            raise BadActivity("The activity log is full. Export it, then clear it.")
        activities.append(saved)
        _save(activities, path)
    return saved


def replace_all(activities: list, path: Path = LOG_PATH) -> int:
    """Replaces the whole log with the screen's copy, so an Undo on screen is an undo here too. Every entry is checked."""
    if not isinstance(activities, list) or len(activities) > MAX_ACTIVITIES:
        raise BadActivity("The activity log could not be read.")
    cleaned = [_checked(a) for a in activities]
    with _lock:
        _save(cleaned, path)
    return len(cleaned)


def clear(path: Path = LOG_PATH) -> int:
    with _lock:
        count = len(load(path))
        _save([], path)
    return count


def with_gifts_since(activities: list[dict], gifts: list[dict]) -> list[dict]:
    """Adds `givenSinceContact`: dollars the donor has given after that contact, from the files now loaded.
    This is what fills the Donated column by itself when a new export shows a gift."""
    by_donor: dict[str, list[tuple[str, float]]] = {}
    for g in gifts:
        if g["amount"] > 0 and g["kind"] != "in_kind":
            by_donor.setdefault(g["constituent_id"], []).append((g["gift_date"], g["amount"]))
    return [{**a, "givenSinceContact": sum(amount for date, amount in by_donor.get(a["constituent_id"], []) if date > a["date"])}
            for a in activities]
