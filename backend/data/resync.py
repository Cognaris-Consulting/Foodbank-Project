"""Re-sync on each new export.

Every export is a full snapshot: the lists are rebuilt from the new files each time. The only things that carry over
between loads are what staff did in the tool (the activity log) and a small record of the previous load
(backend/last-load.json: donor IDs, gift IDs, dates and counts; never names, contact details or scores).

On each load, reconcile() compares the new export with both and:
  - moves a donor in an in-progress column (Contacted, Responded, any custom step) to Donated when the export shows a
    new dollar gift dated after the contact that started this round of asking (source "export", undoable);
  - adds a contact made in Raiser's Edge outside the tool, only for a donor still in To contact (source "crm");
  - flags donors who left the export or became do-not-solicit, and anything that needs a person's eye;
  - returns a plain "what changed since the last load" summary.

Safety: the same export twice changes nothing; an older export warns and writes nothing; a load missing the donor,
gift or contact file is read-only; staff-set stages are never overwritten except the move to Donated on a gift.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import date, timedelta
from pathlib import Path

from . import activity_log
from .files import DonorData

LAST_LOAD_PATH = Path(__file__).resolve().parents[1] / "last-load.json"
DEFAULT_STEPS = ["To contact", "Contacted", "Responded", "Donated"]
DEFAULT_AS_OF = "2026-12-11"
REAL_CONTACT_TYPES = {"phone call", "meeting", "warehouse tour"}
MOVING_KINDS = {"one_time", "grant", "sponsorship"}  # an event ticket or an unknown kind goes to a person instead
FUTURE_SLACK_DAYS = 31
STAFF_DEDUPE_DAYS = 3
NEEDED_FILES = ("donors", "gifts", "contacts")
FILE_LABEL = {"donors": "donor", "gifts": "gift", "contacts": "contact log"}


# ------------------------------------------------------------------ small helpers


def _iso(d: date) -> str:
    return d.isoformat()


def _plus_days(iso: str, days: int) -> str:
    return _iso(date.fromisoformat(iso) + timedelta(days=days))


def _date_cap(today: str) -> str:
    """Dates after this are treated as typing mistakes (a gift dated 2062 must not stop sync for good)."""
    return _plus_days(max(today, DEFAULT_AS_OF), FUTURE_SLACK_DAYS)


def _today(today: str | None) -> str:
    return today or _iso(date.today())


def _money(amount: float) -> str:
    return f"${amount:,.0f}" if amount == int(amount) else f"${amount:,.2f}"


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def clean_latest_gift_date(data: DonorData, today: str | None = None) -> tuple[str | None, int]:
    """The latest gift date no later than the cap, and how many gift rows were dated past it."""
    cap = _date_cap(_today(today))
    dates = [g["gift_date"] for g in data.gifts]
    return max((d for d in dates if d <= cap), default=None), sum(d > cap for d in dates)


def effective_settings(settings: dict | None, data: DonorData, today: str | None = None) -> dict:
    """The lists are scored as of max(settings.asOf, latest gift date), so next week's file moves the lists.
    Send asOfLocked: true to keep an earlier date on purpose."""
    settings = dict(settings or {})
    if settings.get("asOfLocked"):
        return settings
    latest, _ = clean_latest_gift_date(data, today)
    current = settings.get("asOf") or DEFAULT_AS_OF
    if latest and latest > current:
        settings["asOf"] = latest
    return settings


def fingerprint(data: DonorData) -> str:
    """Made from the parsed content, so a renamed or re-saved copy of the same export counts as the same file."""
    content = {
        "donors": sorted([d["constituent_id"], d["do_not_solicit"], d.get("do_not_solicit_blank", False), d["monthly_status"] or ""]
                         for d in data.donors),
        "gifts": sorted([g["gift_id"], g["constituent_id"], g["gift_date"], g["amount"], g["kind"], g["acknowledged"]] for g in data.gifts),
        "contacts": sorted([c["date"], c["constituent_id"], c["contact_type"], c["outcome"]] for c in data.contacts),
        "files": sorted(f["kind"] for f in data.files),
    }
    return hashlib.sha256(json.dumps(content, separators=(",", ":")).encode("utf-8")).hexdigest()


def load_last(path: Path | None = None) -> dict | None:
    path = path or LAST_LOAD_PATH
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) and value.get("version") == 1 else None
    except (OSError, ValueError):
        return None


def save_last(record: dict, path: Path | None = None) -> None:
    path = path or LAST_LOAD_PATH
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(record, indent=1), encoding="utf-8")
    temporary.replace(path)


def _empty_changes(prev: dict | None, latest: str | None) -> dict:
    return {"firstLoad": prev is None, "sameAsLast": False, "olderThanLast": False, "partial": False,
            "previousLatestGiftDate": prev.get("latestGiftDate") if prev else None, "latestGiftDate": latest,
            "movedToDonated": [], "donatedTotal": 0.0, "newDonors": 0, "newOnList": 0, "droppedOff": [], "crmContactsAdded": 0,
            "newlyDoNotSolicit": 0, "cardsFixed": 0, "thanked": 0, "futureDatedGifts": 0,
            "needsReview": list(prev.get("openReview", [])) if prev else [], "sentences": []}


# ------------------------------------------------------------------ the rules


def reconcile(data: DonorData, result: dict, activities: list[dict], last_load: dict | None, *,
              steps: list[str] | None = None, fingerprint_value: str | None = None,
              today: str | None = None) -> tuple[list[dict], dict, dict | None]:
    """Pure: no files read or written. Returns (new activity records, the changes summary, the new last-load record
    or None when nothing should be written)."""
    steps = steps or DEFAULT_STEPS
    first_step, last_step = steps[0], steps[-1]
    contact_step = steps[1] if len(steps) > 2 else "Contacted"
    today = _today(today)
    cap = _date_cap(today)
    prev = last_load
    latest, future = clean_latest_gift_date(data, today)
    changes = _empty_changes(prev, latest)
    changes["futureDatedGifts"] = future
    say = changes["sentences"]
    if future:
        say.append(f"{_plural(future, 'gift is', 'gifts are')} dated more than a month ahead and were left out of the sync. "
                   "Check the dates in Raiser's Edge.")

    kinds = {f["kind"] for f in data.files}
    missing_files = [k for k in NEEDED_FILES if k not in kinds]
    if missing_files:
        changes["partial"] = True
        say.append("This load did not include the " + " or ".join(FILE_LABEL[k] for k in missing_files) +
                   " file, so the board was not synced. Load all three to sync.")
        return [], changes, None

    fp = fingerprint_value or fingerprint(data)
    if prev and prev.get("fingerprint") == fp:
        changes["sameAsLast"] = True
        say.append("This is the same export as last time. Nothing changed.")
        return [], changes, None
    if prev and prev.get("latestGiftDate") and latest and latest < prev["latestGiftDate"]:
        changes["olderThanLast"] = True
        say.append(f"This file is older than the last one (gifts to {latest}, last was {prev['latestGiftDate']}). Nobody was moved.")
        return [], changes, None

    lists = result["lists"]
    donors = {d["constituent_id"]: d for d in data.donors}
    gifts = [g for g in data.gifts if g["gift_date"] <= cap]
    contacts = [c for c in data.contacts if c["date"] <= cap]
    this_week = [r["constituent_id"] for r in lists["thisWeek"]]
    snapshot = {
        "donorIds": sorted(donors),
        "doNotSolicitIds": sorted(cid for cid, d in donors.items() if d["do_not_solicit"]),
        "cardFailedIds": sorted(cid for cid, d in donors.items() if d["monthly_status"] == "Card failed"),
        "thisWeekIds": this_week,
        "thankFirstGiftIds": sorted({t["gift_id"] for t in lists["thankFirst"]}),
        "giftIds": sorted(g["gift_id"] for g in gifts),
    }
    new_last = {"version": 1, "loadedAt": today, "fingerprint": fp, "asOf": lists.get("asOf"), "latestGiftDate": latest,
                "latestContactDate": max((c["date"] for c in contacts), default=None),
                "counts": {"donors": len(donors), "gifts": len(gifts), "contacts": len(contacts)}, **snapshot,
                "openReview": [], "reviewSeen": []}
    if prev is None:
        say.append("Baseline saved. From the next export on, this box says what changed.")
        return [], changes, new_last

    board = activity_log.stage_by_donor(activities, first_step, last_step)
    staff_dates: dict[str, list[str]] = {}
    for a in activities:
        if activity_log.source_of(a) == "staff":
            staff_dates.setdefault(a["constituent_id"], []).append(a["date"])
    used_gifts = {a["gift_id"] for a in activities if a.get("gift_id")}
    crm_keys = {a["crm_key"] for a in activities if a.get("crm_key")}
    prev_gifts = set(prev.get("giftIds", []))
    prev_this_week = set(prev.get("thisWeekIds", []))
    prev_donors = set(prev.get("donorIds", []))
    prev_dns = set(prev.get("doNotSolicitIds", []))
    records: list[dict] = []
    review: list[dict] = []

    def stage_of(cid: str) -> str:
        return board[cid]["stage"] if cid in board else first_step

    def in_progress(cid: str) -> bool:
        return stage_of(cid) not in (first_step, last_step)

    # Rule 6: a contact made in Raiser's Edge outside the tool. Only contacts newer than the last export, only for a
    # donor still in To contact, and never one staff already logged within a few days of it.
    last_contact = prev.get("latestContactDate")
    if last_contact:
        for c in sorted(contacts, key=lambda c: (c["date"], c["constituent_id"])):
            cid, when = c["constituent_id"], c["date"]
            key = f"{cid}|{when}|{c['contact_type']}"
            if when <= last_contact or c["contact_type"].strip().lower() not in REAL_CONTACT_TYPES or key in crm_keys:
                continue
            if stage_of(cid) != first_step:
                continue
            if any(abs((date.fromisoformat(when) - date.fromisoformat(d)).days) <= STAFF_DEDUPE_DAYS for d in staff_dates.get(cid, [])):
                continue
            records.append({"id": uuid.uuid4().hex, "constituent_id": cid, "date": when, "step": contact_step, "source": "crm",
                            "crm_key": key, "notes": f"{c['contact_type']} recorded in Raiser's Edge"})
            crm_keys.add(key)
            board[cid] = {"stage": contact_step, "cycleStart": when, "lastStaffDate": None}
            changes["crmContactsAdded"] += 1

    # Rule 1: a new dollar gift after the contact that started this round moves the card to Donated.
    current_gift_ids = {g["gift_id"]: g for g in gifts}
    by_donor: dict[str, list[dict]] = {}
    for g in gifts:
        by_donor.setdefault(g["constituent_id"], []).append(g)
    moved: set[str] = set()
    for cid in sorted(board):
        start = board[cid]["cycleStart"]
        if not in_progress(cid) or start is None:
            continue
        new = sorted((g for g in by_donor.get(cid, []) if g["gift_id"] not in used_gifts and g["gift_id"] not in prev_gifts
                      and not g["gift_id"].startswith("row-") and g["amount"] > 0 and g["kind"] not in ("in_kind", "recurring")
                      and g["gift_date"] >= start), key=lambda g: (g["gift_date"], g["gift_id"]))
        for g in new:
            if g["gift_date"] == start:
                review.append({"key": f"{cid}|{g['gift_id']}|same_day", "constituent_id": cid, "reason": "same_day_gift",
                               "detail": f"Gift {g['gift_id']} of {_money(g['amount'])} is dated the same day as the contact "
                                         f"({start}). Move to Donated if it came after?"})
            elif g["kind"] not in MOVING_KINDS:
                review.append({"key": f"{cid}|{g['gift_id']}|kind", "constituent_id": cid, "reason": "event_or_other_gift",
                               "detail": f"{g['gift_type'] or 'Gift'} {g['gift_id']} of {_money(g['amount'])} on {g['gift_date']}. "
                                         "Count it as Donated?"})
            elif cid not in moved:
                moved.add(cid)
                record = {"id": uuid.uuid4().hex, "constituent_id": cid, "date": g["gift_date"], "step": last_step, "source": "export",
                          "gift_id": g["gift_id"], "amount": g["amount"], "loadedOn": today, "notes": "Seen in export"}
                records.append(record)
                changes["movedToDonated"].append({"constituent_id": cid, "gift_id": g["gift_id"], "gift_date": g["gift_date"],
                                                  "amount": g["amount"], "activity_id": record["id"]})
                changes["donatedTotal"] += g["amount"]

    # A gift that moved someone and is now gone or zero (refunded, deleted): never reversed by itself.
    undone = {a.get("undoes") for a in activities if activity_log.source_of(a) == "undo"}
    for a in activities:
        if activity_log.source_of(a) == "export" and a["id"] not in undone and a.get("gift_id"):
            g = current_gift_ids.get(a["gift_id"])
            if g is None or g["amount"] <= 0:
                review.append({"key": f"{a['constituent_id']}|{a['gift_id']}|gift_gone", "constituent_id": a["constituent_id"],
                               "reason": "gift_gone", "detail": f"Gift {a['gift_id']} that moved this donor to Donated is no longer "
                                                                "in the export. Undo the move?"})

    # Rules 4 and 5: left the export, or newly do-not-solicit.
    dropped = changes["droppedOff"]
    for cid in sorted(set(board) | prev_this_week):
        if cid not in donors and cid in prev_donors:
            if cid in board:
                review.append({"key": f"{cid}||missing", "constituent_id": cid, "reason": "missing",
                               "detail": "No longer in the donor export (merged or deleted in Raiser's Edge?). Their history is kept."})
            dropped.append({"constituent_id": cid, "reason": "missing"})
    for cid, d in sorted(donors.items()):
        if d["do_not_solicit"] and cid not in prev_dns and cid in prev_donors:
            if d.get("do_not_solicit_blank"):
                review.append({"key": f"{cid}||dns_blank", "constituent_id": cid, "reason": "do_not_solicit_blank",
                               "detail": "The do-not-solicit cell is blank in this export, so the donor is held. Check Raiser's Edge."})
            else:
                changes["newlyDoNotSolicit"] += 1
                if cid in board:
                    review.append({"key": f"{cid}||dns", "constituent_id": cid, "reason": "do_not_solicit",
                                   "detail": "Now marked do not solicit. The card is held off the board."})
            if cid in prev_this_week:
                dropped.append({"constituent_id": cid, "reason": "do_not_solicit"})

    # Rule 2: gave on their own (still in To contact) and left the list; then anyone else who left the list.
    now_this_week = set(this_week)
    already = {x["constituent_id"] for x in dropped}
    for cid in sorted(prev_this_week - now_this_week - already - moved):
        if cid not in donors:
            continue
        gave = any(g["gift_id"] not in prev_gifts and g["amount"] > 0 and g["kind"] in MOVING_KINDS for g in by_donor.get(cid, []))
        if gave and stage_of(cid) == first_step:
            dropped.append({"constituent_id": cid, "reason": "gave_on_own"})
        elif cid not in board:
            dropped.append({"constituent_id": cid, "reason": "no_longer_ranked"})

    # Rule 3: new donors and new names on the call list.
    changes["newDonors"] = len(set(donors) - prev_donors)
    changes["newOnList"] = len(now_this_week - prev_this_week)

    # Rule 7: a failed monthly card that works again. Rule 8: a thank-first gift now acknowledged.
    for cid in prev.get("cardFailedIds", []):
        d = donors.get(cid)
        if d and d["monthly_status"] != "Card failed":
            changes["cardsFixed"] += 1
            if in_progress(cid) and cid not in moved:
                review.append({"key": f"{cid}||card_fixed", "constituent_id": cid, "reason": "card_fixed",
                               "detail": "The monthly card that failed is working again since the contact. Move to Donated?"})
    changes["thanked"] = sum(1 for gid in prev.get("thankFirstGiftIds", [])
                             if gid in current_gift_ids and current_gift_ids[gid]["acknowledged"])

    # Review items persist until dismissed, and each one is raised only once.
    seen = set(prev.get("reviewSeen", []))
    open_items = [r for r in prev.get("openReview", [])]
    for item in review:
        if item["key"] not in seen:
            seen.add(item["key"])
            open_items.append(item)
    new_last["openReview"], new_last["reviewSeen"] = open_items, sorted(seen)
    changes["needsReview"] = open_items
    changes["donatedTotal"] = round(changes["donatedTotal"], 2)
    say.extend(_sentences(changes))
    return records, changes, new_last


def _sentences(c: dict) -> list[str]:
    out = []
    n = len(c["movedToDonated"])
    if n:
        out.append(f"{_plural(n, 'donor', 'donors')} you contacted gave {_money(c['donatedTotal'])} since the last file "
                   "and moved to Donated.")
    if c["newOnList"]:
        out.append(f"{_plural(c['newOnList'], 'new donor is', 'new donors are')} on the call list.")
    own = sum(1 for d in c["droppedOff"] if d["reason"] == "gave_on_own")
    if own:
        out.append(f"{_plural(own, 'donor', 'donors')} gave on their own and left the list.")
    if c["newlyDoNotSolicit"]:
        out.append(f"{_plural(c['newlyDoNotSolicit'], 'donor is', 'donors are')} now marked do not solicit.")
    missing = sum(1 for d in c["droppedOff"] if d["reason"] == "missing")
    if missing:
        out.append(f"{_plural(missing, 'donor is', 'donors are')} no longer in the export.")
    if c["crmContactsAdded"]:
        out.append(f"{_plural(c['crmContactsAdded'], 'contact', 'contacts')} made in Raiser's Edge "
                   f"{'was' if c['crmContactsAdded'] == 1 else 'were'} added.")
    if c["cardsFixed"]:
        out.append(f"{_plural(c['cardsFixed'], 'monthly card', 'monthly cards')} that failed {'works' if c['cardsFixed'] == 1 else 'work'} again.")
    if c["thanked"]:
        out.append(f"{_plural(c['thanked'], 'gift', 'gifts')} on Thank first {'has' if c['thanked'] == 1 else 'have'} been thanked.")
    if c["needsReview"]:
        out.append(f"{_plural(len(c['needsReview']), 'item needs', 'items need')} a person's eye.")
    if not out:
        out.append("No changes to the board since the last file.")
    return out


# ------------------------------------------------------------------ the board on each answer


def attach_board(result: dict, data: DonorData, activities: list[dict], steps: list[str] | None = None) -> None:
    """Adds stage and givenSinceContact to every ranked row, and offList: cards on the board that are not on any list
    (Donated, held, or no longer ranked). Holds are recomputed from the current export every time."""
    steps = steps or DEFAULT_STEPS
    board = activity_log.stage_by_donor(activities, steps[0], steps[-1])
    donors = {d["constituent_id"]: d for d in data.donors}
    have_donor_file = any(f["kind"] == "donors" for f in data.files)
    given: dict[str, float] = {}
    for g in data.gifts:
        entry = board.get(g["constituent_id"])
        if entry and entry["cycleStart"] and g["gift_date"] > entry["cycleStart"] and g["amount"] > 0 and g["kind"] != "in_kind":
            given[g["constituent_id"]] = given.get(g["constituent_id"], 0) + g["amount"]
    lists = result["lists"]
    listed = set()
    for key in ("thisWeek", "forDirector", "all"):
        for row in lists[key]:
            cid = row["constituent_id"]
            listed.add(cid)
            row["stage"] = board[cid]["stage"] if cid in board else steps[0]
            row["givenSinceContact"] = round(given.get(cid, 0), 2)
    off = []
    for cid, entry in sorted(board.items()):
        hold = None
        if have_donor_file and cid not in donors:
            hold = "missing"
        elif cid in donors and donors[cid]["do_not_solicit"]:
            hold = "do_not_solicit"
        if cid in listed and hold is None:
            continue
        if entry["stage"] == steps[0] and hold is None:
            continue
        off.append({"constituent_id": cid, "display_name": donors[cid]["display_name"] if cid in donors else "",
                    "stage": entry["stage"], "givenSinceContact": round(given.get(cid, 0), 2), "hold": hold})
    result["offList"] = off
    result["steps"] = steps


def sync(data: DonorData, result: dict, steps: list[str] | None = None, today: str | None = None,
         fingerprint_value: str | None = None) -> dict:
    """Reconciles under the activity log's lock (a double-click cannot count one gift twice), writes the new
    activities and last-load.json, and puts `changes`, `steps` and `offList` on the result."""
    steps = steps if isinstance(steps, list) and len(steps) >= 2 and all(isinstance(s, str) for s in steps) else DEFAULT_STEPS
    with activity_log._lock:
        activities = activity_log.load()
        records, changes, new_last = reconcile(data, result, activities, load_last(), steps=steps,
                                               fingerprint_value=fingerprint_value, today=today)
        saved = activity_log.append_many(records)
        if new_last is not None:
            save_last(new_last)
    attach_board(result, data, activities + saved, steps)
    result["changes"] = changes
    return result


def undo(activity_id: str, today: str | None = None) -> dict:
    """Cancels one activity. The card goes back to the stage it had without it. A gift's ID stays counted, so the
    same gift never moves the donor to Donated again. Raises KeyError if unknown, ValueError if it cannot be undone."""
    with activity_log._lock:
        activities = activity_log.load()
        target = next((a for a in activities if a.get("id") == activity_id), None)
        if target is None:
            raise KeyError(activity_id)
        if activity_log.source_of(target) == "undo" or any(a.get("undoes") == activity_id for a in activities):
            raise ValueError("That activity has already been undone, or is itself an undo.")
        record = {"id": uuid.uuid4().hex, "constituent_id": target["constituent_id"], "date": _today(today),
                  "source": "undo", "undoes": activity_id, "notes": f"Undid: {target.get('step') or 'note'}"}
        board = activity_log.stage_by_donor(activities + [record])
        record["step"] = board[target["constituent_id"]]["stage"] if target["constituent_id"] in board else DEFAULT_STEPS[0]
        return activity_log.append_many([record])[0]


def dismiss_review(key: str) -> bool:
    with activity_log._lock:
        last = load_last()
        if not last or not any(r["key"] == key for r in last.get("openReview", [])):
            return False
        last["openReview"] = [r for r in last["openReview"] if r["key"] != key]
        save_last(last)
        return True


def reset() -> bool:
    with activity_log._lock:
        try:
            LAST_LOAD_PATH.unlink()
            return True
        except FileNotFoundError:
            return False
