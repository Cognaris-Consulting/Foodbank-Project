"""The activity log: every card move and contact, kept in one file on this laptop (backend/activity-log.json).

It holds donor IDs and whatever staff type in the notes box, so it is never committed and never leaves the laptop.

The tool's own records are append-only; the screen may replace staff's records with its copy (replace_all).
Each record has a `source`:
  staff   typed or dragged by a person in the tool (records written before `source` existed read as staff)
  export  written by re-sync: a gift in a new export moved the card to Donated (has gift_id, amount, gift_date)
  crm     written by re-sync: a contact made in Raiser's Edge outside the tool (has crm_key)
  undo    cancels the record named in `undoes`

The board stage is never stored: stage_by_donor() folds the log in the order it was written.
"""

from __future__ import annotations

import json
import re
import threading
import uuid
from pathlib import Path

LOG_PATH = Path(__file__).resolve().parents[1] / "activity-log.json"
CHANNELS = ("called", "emailed", "mailed")
RESULTS = ("no_answer", "left_voicemail", "spoke")
MAX_NOTES = 2000
MAX_ACTIVITIES = 50_000
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_lock = threading.RLock()  # re-sync holds it from reading the log to writing it


class BadActivity(ValueError):
    pass


def load(path: Path | None = None) -> list[dict]:
    path = path or LOG_PATH  # read at call time, so tests can point it elsewhere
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
    """Checks one activity typed or dragged by staff. Returns a clean copy with an id, or raises BadActivity."""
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
            "constituent_id": cid, "date": date, "step": step.strip(), "channel": channel, "result": result, "notes": notes,
            "source": "staff"}


def add(activity: dict, path: Path | None = None) -> dict:
    """Checks one activity and appends it. Returns it with its id."""
    path = path or LOG_PATH
    saved = _checked(activity)
    with _lock:
        activities = load(path)
        if len(activities) >= MAX_ACTIVITIES:
            raise BadActivity("The activity log is full. Export it, then clear it.")
        activities.append(saved)
        _save(activities, path)
    return saved


def replace_all(activities: list, path: Path | None = None) -> int:
    """Replaces staff's part of the log with the screen's copy, so an Undo on screen is an undo here too. Every entry is
    checked. Records the tool wrote itself (re-sync's moves to Donated, Raiser's Edge contacts, undos) are not on the
    screen's copy and are kept, in place: the screen's log must not erase what an export showed. A staff record the
    screen no longer has is dropped; one it changed is updated where it stood; a new one is added at the end.
    Returns how many records the screen sent."""
    path = path or LOG_PATH
    if not isinstance(activities, list) or len(activities) > MAX_ACTIVITIES:
        raise BadActivity("The activity log could not be read.")
    with _lock:
        current = load(path)
        tool_ids = {a.get("id") for a in current if source_of(a) != "staff"}
        # A tool-written record sent back by the screen stays as the back end wrote it.
        cleaned = [_checked(a) for a in activities if not (isinstance(a, dict) and a.get("id") in tool_ids)]
        incoming = {a["id"]: a for a in cleaned}
        merged, placed = [], set()
        for a in current:
            if source_of(a) != "staff":
                merged.append(a)
            elif a.get("id") in incoming and a["id"] not in placed:
                merged.append(incoming[a["id"]])
                placed.add(a["id"])
        merged += [a for a in cleaned if a["id"] not in placed and not placed.add(a["id"])]
        if len(merged) > MAX_ACTIVITIES:
            raise BadActivity("The activity log is full. Export it, then clear it.")
        _save(merged, path)
    return len(activities)


def clear(path: Path | None = None) -> int:
    path = path or LOG_PATH
    with _lock:
        count = len(load(path))
        _save([], path)
    return count


def append_many(records: list[dict], path: Path | None = None) -> list[dict]:
    """Appends records written by the tool itself (re-sync, undo). Each gets an id. Call while holding _lock."""
    path = path or LOG_PATH
    saved = [{"id": uuid.uuid4().hex, "channel": None, "result": None, "notes": "", **r} for r in records]
    if saved:
        with _lock:
            activities = load(path)
            if len(activities) + len(saved) > MAX_ACTIVITIES:
                raise BadActivity("The activity log is full. Export it, then clear it.")
            _save(activities + saved, path)
    return saved


def source_of(activity: dict) -> str:
    return activity.get("source") or "staff"


def stage_by_donor(activities: list[dict], first_step: str = "To contact", last_step: str = "Donated") -> dict[str, dict]:
    """The board, folded from the log in the order it was written (not by date: an undo typed today must win over a
    gift dated next week). Undone records and undo records are skipped; records with no step are notes.

    Returns {constituent_id: {"stage", "cycleStart", "lastStaffDate"}}. cycleStart is the date the donor first left
    `first_step` in the current round of asking; a gift after it is a gift after contact. A donor with no
    activities is not in the result (they are "To contact")."""
    undone = {a.get("undoes") for a in activities if source_of(a) == "undo"}
    board: dict[str, dict] = {}
    for a in activities:
        cid = a.get("constituent_id")
        if source_of(a) == "staff":
            entry = board.setdefault(cid, {"stage": first_step, "cycleStart": None, "lastStaffDate": None, "closed": False})
            if a["id"] not in undone:
                entry["lastStaffDate"] = max(entry["lastStaffDate"] or "", a["date"])
        if source_of(a) == "undo" or a["id"] in undone or not a.get("step"):
            continue
        entry = board.setdefault(cid, {"stage": first_step, "cycleStart": None, "lastStaffDate": None, "closed": False})
        step = a["step"]
        if step == first_step:
            entry.update(cycleStart=None, closed=False)
        elif step == last_step:
            entry["closed"] = True
        elif entry["cycleStart"] is None or entry["closed"]:
            entry.update(cycleStart=a["date"], closed=False)
        entry["stage"] = step
    for entry in board.values():
        entry.pop("closed")
    return board


def with_gifts_since(activities: list[dict], gifts: list[dict]) -> list[dict]:
    """Adds `givenSinceContact`: dollars the donor has given after that contact, from the files now loaded.
    This is what fills the Donated column by itself when a new export shows a gift."""
    by_donor: dict[str, list[tuple[str, float]]] = {}
    for g in gifts:
        if g["amount"] > 0 and g["kind"] != "in_kind":
            by_donor.setdefault(g["constituent_id"], []).append((g["gift_date"], g["amount"]))
    return [{**a, "givenSinceContact": sum(amount for date, amount in by_donor.get(a["constituent_id"], []) if date > a["date"])}
            for a in activities]
