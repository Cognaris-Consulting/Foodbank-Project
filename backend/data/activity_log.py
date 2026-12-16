"""The activity log: every card move and contact, kept in one file on this laptop (backend/activity-log.json).

It holds donor IDs and whatever staff type in the notes box, so it is never committed and never leaves the laptop.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import date as _date
from pathlib import Path

from . import store

LOG_PATH = store.data_dir() / "activity-log.json"
CHANNELS = ("called", "emailed", "mailed")
# "promised": the donor said they will give. Send follow_up_on (YYYY-MM-DD) for when to check; without it the
# ranking follows up 30 days after the contact. Until then the donor is off To contact (logic/outreach.py).
RESULTS = ("no_answer", "left_voicemail", "spoke", "promised")
MAX_NOTES = 2000
MAX_ACTIVITIES = 50_000
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_lock = threading.Lock()


def _real_date(text) -> bool:
    """True for a YYYY-MM-DD date that exists (not 2027-02-30 or 2026-13-45)."""
    if not isinstance(text, str) or not _ISO.match(text):
        return False
    try:
        _date.fromisoformat(text)
    except ValueError:
        return False
    return True


class BadActivity(ValueError):
    pass


def load(path: Path = LOG_PATH) -> list[dict]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, list) else []
    except (OSError, ValueError):
        return []


def _save(activities: list[dict], path: Path) -> None:
    store.write_json(path, activities)  # the log is never left half-written, and only this user may open it


def _checked(activity: dict, cut_notes: bool = False) -> dict:
    """Checks one activity. Returns a clean copy with an id, or raises BadActivity.
    cut_notes: notes that are too long are cut to the limit instead of refused (for the whole-log save)."""
    if not isinstance(activity, dict):
        raise BadActivity("An activity could not be read.")
    cid, date, step = activity.get("constituent_id"), activity.get("date"), activity.get("step")
    channel, result, notes = activity.get("channel"), activity.get("result"), activity.get("notes") or ""
    if not store.valid_donor_id(cid):
        raise BadActivity("The donor ID is missing or not valid.")
    if not isinstance(date, str) or not _ISO.match(date):
        raise BadActivity("The date must look like 2026-12-11.")
    if not _real_date(date):
        raise BadActivity("That date does not exist.")
    if not isinstance(step, str) or not 1 <= len(step.strip()) <= 60:
        raise BadActivity("The step name is missing or too long.")
    if channel is not None and channel not in CHANNELS:
        raise BadActivity("The channel must be called, emailed or mailed.")
    if result is not None and result not in RESULTS:
        raise BadActivity("The result must be no_answer, left_voicemail, spoke or promised.")
    follow_up = activity.get("follow_up_on")
    if follow_up is not None and (not isinstance(follow_up, str) or not _ISO.match(follow_up)):
        raise BadActivity("The follow-up date must look like 2027-01-15.")
    if follow_up is not None and not _real_date(follow_up):
        raise BadActivity("That date does not exist.")
    if follow_up is not None and follow_up < date:
        raise BadActivity("The follow-up date cannot be before the contact.")
    if not isinstance(notes, str):
        raise BadActivity("The notes could not be read.")
    if len(notes) > MAX_NOTES:
        if not cut_notes:
            raise BadActivity(f"The notes are too long. Keep them to {MAX_NOTES} characters.")
        notes = notes[:MAX_NOTES]
    given = activity.get("id")
    clean = {"id": given if isinstance(given, str) and re.match(r"^[A-Za-z0-9_-]{1,64}$", given) else uuid.uuid4().hex,
             "constituent_id": cid, "date": date, "step": step.strip(), "channel": channel, "result": result, "notes": notes}
    if follow_up is not None:
        clean["follow_up_on"] = follow_up  # only present when given
    return clean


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
    """Replaces the whole log with the screen's copy, so an Undo on screen is an undo here too.

    Every entry is checked, and one entry that cannot be used is left out rather than stopping the whole log
    from being saved: otherwise every call logged after it would be lost. Notes that are too long are cut to
    the limit. Returns how many entries were saved (the caller can count the ones left out).
    A list in which every entry is unusable replaces nothing (BadActivity)."""
    if not isinstance(activities, list) or len(activities) > MAX_ACTIVITIES:
        raise BadActivity("The activity log could not be read.")
    cleaned = []
    for activity in activities:
        try:
            cleaned.append(_checked(activity, cut_notes=True))
        except BadActivity:
            continue
    if activities and not cleaned:
        raise BadActivity("None of the activities could be read, so the saved log was kept as it was.")
    with _lock:
        _save(cleaned, path)
    return len(cleaned)


def ever_saved(path: Path = LOG_PATH) -> bool:
    """True once the log has been written at least once, even if it is empty now."""
    return path.exists()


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
        # Money received only: a pledge is a promise, and in-kind gifts, write-offs and refunds are not dollars given.
        if g["amount"] > 0 and g.get("kind") not in ("in_kind", "pledge", "write_off", "refund") \
                and g.get("counts_as_money", True) is not False:
            by_donor.setdefault(g["constituent_id"], []).append((g["gift_date"], g["amount"]))
    return [{**a, "givenSinceContact": sum(amount for date, amount in by_donor.get(a["constituent_id"], []) if date > a["date"])}
            for a in activities]
