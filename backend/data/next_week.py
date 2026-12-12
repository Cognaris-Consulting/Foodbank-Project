"""An invented "next week's export", built from the sample files and the activity log, for the demo and the tests.

Every name and number in it is invented. It changes the sample the way a real week would:
  - 3 donors staff moved to an in-progress column get a new one-time gift after their contact (they move to Donated)
  - 1 gets a gift dated the same day as the contact (needs a person: which came first?)
  - 1 gets a monthly recurring charge, 1 an in-kind food drive (neither moves anyone)
  - 1 new donor, 1 donor removed (merged or deleted), 1 donor newly do not solicit
  - 1 phone call made in Raiser's Edge outside the tool, and each call staff logged in the tool but left in To contact
    is mirrored in the contact log (as when staff also enter it in Raiser's Edge), to show it is not added twice
  - 1 Thank first gift acknowledged

Roles go to in-progress donors in the order staff moved them; when there are too few, to other donors (seeded).
"""

from __future__ import annotations

import csv
import io
import random
from datetime import date, timedelta

from . import activity_log

NEW_DONOR_ID = "C199901"
NEW_DONOR_NAME = "Marlow Quillfeather"  # invented
MOVER_AMOUNTS = (250.0, 500.0, 1000.0)


def _read(content: bytes) -> tuple[list[str], list[dict]]:
    reader = csv.DictReader(io.StringIO(content.decode("utf-8-sig")))
    return list(reader.fieldnames or []), list(reader)


def _write(header: list[str], rows: list[dict]) -> bytes:
    out = io.StringIO(newline="")
    writer = csv.DictWriter(out, fieldnames=header, lineterminator="\r\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue().encode("utf-8")


def _plus(iso: str, days: int) -> str:
    return (date.fromisoformat(iso) + timedelta(days=days)).isoformat()


def make_next_week(files: list[tuple[str, bytes]], activities: list[dict], seed: int = 7) -> tuple[list[tuple[str, bytes]], dict]:
    """Returns (the new files, a plan saying which donor ID got which change). The plan has IDs only, no names."""
    by_name = dict(files)
    donors_name = next(n for n in by_name if "constituent" in n.lower())
    gifts_name = next(n for n in by_name if "gift" in n.lower())
    contacts_name = next(n for n in by_name if "contact" in n.lower())
    d_head, donors = _read(by_name[donors_name])
    g_head, gifts = _read(by_name[gifts_name])
    c_head, contacts = _read(by_name[contacts_name])
    rng = random.Random(seed)

    # Built from what staff did only. Re-sync's own records (a move to Donated seen in an export, a Raiser's Edge
    # contact) must not change the file, or loading "next week" a second time would be a different export.
    tool_written = {a["id"] for a in activities if activity_log.source_of(a) in ("export", "crm")}
    activities = [a for a in activities if a["id"] not in tool_written and a.get("undoes") not in tool_written]
    board = activity_log.stage_by_donor(activities)
    in_progress = []
    for a in activities:  # the order staff moved them
        cid = a["constituent_id"]
        if cid in board and board[cid]["stage"] not in ("To contact", "Donated") and board[cid]["cycleStart"] and cid not in in_progress:
            in_progress.append(cid)
    known = {d["constituent_id"] for d in donors}
    in_progress = [cid for cid in in_progress if cid in known]
    others = sorted(cid for cid in known if cid not in board and not any(
        d["constituent_id"] == cid and d["do_not_solicit"].strip().lower() != "no" for d in donors))
    rng.shuffle(others)
    pool = in_progress + others
    movers, same_day, recurring, in_kind, removed, dns = pool[0:3], pool[3], pool[4], pool[5], pool[6], pool[7]
    crm_call = others[8]

    latest_gift = max(g["gift_date"] for g in gifts)
    latest_activity = max((a["date"] for a in activities), default=latest_gift)
    day0 = max(latest_gift, latest_activity)
    template = dict(gifts[0])
    new_gifts: list[dict] = []

    def gift(gid: str, cid: str, when: str, amount: float, gift_type: str, method: str = "Check") -> None:
        new_gifts.append({**template, "gift_id": gid, "constituent_id": cid, "gift_date": when, "amount": f"{amount:.2f}",
                          "payment_method": method, "appeal_code": "UNSOL", "fund": "General operating", "gift_type": gift_type,
                          "acknowledged": "no", "acknowledged_on": ""})

    for i, (cid, amount) in enumerate(zip(movers, MOVER_AMOUNTS)):
        gift(f"GNW{i + 1:04d}", cid, _plus(day0, i + 1), amount, "One-time")
    same_day_date = board[same_day]["cycleStart"] if same_day in board and board[same_day]["cycleStart"] else _plus(day0, 1)
    gift("GNW0004", same_day, same_day_date, 100.0, "One-time")
    gift("GNW0005", recurring, _plus(day0, 2), 25.0, "Recurring", "Recurring card")
    gift("GNW0006", in_kind, _plus(day0, 2), 0.0, "In-kind food drive: 400 lb", "In-kind")
    gift("GNW0007", NEW_DONOR_ID, _plus(day0, 1), 75.0, "One-time")

    # One Thank first gift is now acknowledged: $100 or more, not acknowledged, at least 5 days before the old as-of.
    thanked = next(g for g in sorted(gifts, key=lambda g: (g["gift_date"], g["gift_id"]))
                   if g["acknowledged"].strip().lower() != "yes" and float(g["amount"] or 0) >= 100 and g["gift_date"] <= "2026-12-06"
                   and g["constituent_id"] != removed)
    thanked["acknowledged"], thanked["acknowledged_on"] = "yes", _plus(day0, 1)

    donors = [d for d in donors if d["constituent_id"] != removed]
    gifts = [g for g in gifts if g["constituent_id"] != removed] + new_gifts
    contacts = [c for c in contacts if c["constituent_id"] != removed]
    for d in donors:
        if d["constituent_id"] == dns:
            d["do_not_solicit"] = "yes"
    new_donor = {k: "" for k in d_head}
    new_donor.update({"constituent_id": NEW_DONOR_ID, "display_name": NEW_DONOR_NAME, "constituent_type": "Individual",
                      "has_email": "yes", "has_phone": "yes", "do_not_solicit": "no", "first_gift_date": _plus(day0, 1),
                      "first_gift_channel": "Check", "last_gift_date": _plus(day0, 1), "last_gift_amount": "75.00", "gift_count": "1"})
    donors.append(new_donor)

    contacts.append({"date": _plus(day0, 1), "constituent_id": crm_call, "staff_role": "Development Coordinator",
                     "contact_type": "Phone call", "outcome": "Spoke"})
    mirrored = []
    for a in activities:
        cid = a["constituent_id"]
        if activity_log.source_of(a) == "staff" and a.get("channel") == "called" and board.get(cid, {}).get("stage") == "To contact" and cid in known:
            contacts.append({"date": a["date"], "constituent_id": cid, "staff_role": "Development Coordinator",
                             "contact_type": "Phone call", "outcome": "Left voicemail"})
            mirrored.append(cid)

    out = dict(by_name)
    out[donors_name], out[gifts_name], out[contacts_name] = _write(d_head, donors), _write(g_head, gifts), _write(c_head, contacts)
    plan = {"movers": movers, "moversOnBoard": [cid for cid in movers if cid in in_progress], "moverGiftIds": ["GNW0001", "GNW0002", "GNW0003"][:len(movers)], "sameDay": same_day,
            "recurring": recurring, "inKind": in_kind, "newDonor": NEW_DONOR_ID, "removed": removed, "doNotSolicit": dns,
            "crmCall": crm_call, "mirroredCrm": mirrored, "thankedGiftId": thanked["gift_id"], "latestGiftDate": max(g["gift_date"] for g in gifts)}
    return list(out.items()), plan
