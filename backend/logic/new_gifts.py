"""New gifts since the last import: who gave overnight, largest first, for a thank-you (the CEO takes the big ones).

Each time real export files are loaded, every money gift's key is noted with the day it was first seen
(data/gifts_seen.py). A gift is "new" when:

  - it was first seen at a later import than the very first one, and is dated no more than LATE_ENTRY_DAYS
    before that day (a gift dated years back that only now appears is an export with a wider date range,
    not a new gift); or
  - it was seen at the very first import (the baseline) and is dated in the BASELINE_DAYS before it.

A new gift stays on the list until it is thanked: the export marks it acknowledged, or the board logged a
thank-you step for that donor on or after the gift date. Gifts from the latest import stay even once thanked,
so the morning's list is complete (each says whether it is thanked). Pledges, write-offs, refunds and in-kind
gifts are never new gifts: only money received counts.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date

from data import gifts_seen

from . import formula
from .formula import add_days, days_between, dollars, is_money, short_date

BASELINE_DAYS = 7
LATE_ENTRY_DAYS = 60
# How far back from a gift a call, email, letter, meeting or tour counts as "they were contacted first".
CONTACTED_WITHIN_DAYS = 90
MAX_LISTED = 500
OUTREACH = ("call", "meeting", "tour", "email", "mail")


def _since_words(since: str, today: str) -> str:
    gap = days_between(since, today)
    if gap <= 0:
        return "earlier today"
    if gap == 1:
        return "yesterday"
    if gap < 7:
        return date.fromisoformat(since).strftime("%A")
    return short_date(since)


def _summary(rows: list[dict], since: str | None, today: str, latest: str) -> dict:
    """The count, total and CEO count cover only gifts first seen at this import and not yet thanked. Older gifts
    still waiting for a thank-you are counted on their own (earlierCount), so they are never called new again."""
    fresh = [r for r in rows if r["firstSeen"] == latest and not r["thanked"]]
    earlier = [r for r in rows if r["firstSeen"] != latest and not r["thanked"]]
    count, total, ceo = len(fresh), sum(r["amount"] for r in fresh), sum(r["forCeo"] for r in fresh)
    when = f"since {_since_words(since, today)}" if since else f"in the {BASELINE_DAYS} days before the first import"
    still = (f"{len(earlier):,} earlier gift{'s' if len(earlier) != 1 else ''} still to thank" if earlier else "")
    if count == 0:
        text = f"No new gifts {when}." + (f" {still[0].upper()}{still[1:]}." if still else "")
    else:
        text = (f"{count:,} new gift{'s' if count != 1 else ''} {when}, {dollars(total)} in all"
                + (f", {ceo} for a thank-you call from the CEO" if ceo else "")
                + (f", plus {still}" if still else "") + ".")
    return {"count": count, "total": round(total, 2), "forCeo": ceo, "since": since,
            "earlierCount": len(earlier), "earlierTotal": round(sum(r["amount"] for r in earlier), 2), "text": text}


def new_gifts(data, store: dict | None, contacts: list[dict], activities: list[dict] | None, big_gift: float,
              today: str | None = None) -> dict:
    """{"newGifts": [...], "newGiftsSummary": {...} | None, "newGiftDonors": [...]}.

    store: from gifts_seen.load() / record(); None (the sample) gives an empty answer.
    contacts: the merged contact history (export + board), for wasContacted.
    activities: the board's log, for thank-you steps."""
    empty = {"newGifts": [], "newGiftsSummary": None, "newGiftDonors": []}
    if not store or not store.get("imports"):
        return empty
    today = today or formula.today_iso()
    imports, seen = store["imports"], store["seen"]
    baseline, latest = imports[0], imports[-1]
    since = imports[-2] if len(imports) >= 2 else None

    # A gift split across funds shares one key: add the parts together.
    grouped: dict[str, dict] = {}
    for g in data.gifts:
        if not is_money(g):
            continue
        key = gifts_seen.gift_key(g)
        held = grouped.get(key)
        if held is None:
            grouped[key] = {**g, "_thanked": g.get("thanked_in_export") is True}
        else:
            held["amount"] += g["amount"]
            held["_thanked"] = held["_thanked"] or g.get("thanked_in_export") is True

    thank_steps: dict[str, list[str]] = defaultdict(list)
    for a in activities or []:
        if isinstance(a, dict) and "thank" in str(a.get("step") or "").lower() and isinstance(a.get("date"), str):
            thank_steps[str(a.get("constituent_id") or "").upper()].append(a["date"])
    outreach: dict[str, list[str]] = defaultdict(list)
    for c in contacts:
        if c.get("contact_kind") in OUTREACH and not str(c.get("kind", "")).startswith("thank-you"):
            outreach[c["constituent_id"]].append(c["date"])
    donors = {d["constituent_id"]: d for d in data.donors}

    rows = []
    for key, g in grouped.items():
        first = seen.get(key)
        if first is None:
            continue
        window = BASELINE_DAYS if first == baseline else LATE_ENTRY_DAYS
        if days_between(g["gift_date"], first) > window:
            continue
        cid = g["constituent_id"]
        thanked = g["_thanked"] or any(d >= g["gift_date"] for d in thank_steps.get(cid, ()))
        if thanked and first != latest:
            continue  # thanked after an earlier import: done
        start = add_days(g["gift_date"], -CONTACTED_WITHIN_DAYS)
        donor = donors.get(cid, {})
        rows.append({
            "constituent_id": cid, "display_name": donor.get("display_name"), "gift_id": g["gift_id"],
            "gift_date": g["gift_date"], "amount": round(g["amount"], 2), "firstSeen": first,
            "forCeo": g["amount"] >= big_gift, "thanked": thanked,
            "wasContacted": any(start <= d <= g["gift_date"] for d in outreach.get(cid, ())),
        })
    rows.sort(key=lambda r: (-r["amount"], r["gift_date"], r["constituent_id"]))
    summary = _summary(rows, since, today, latest)

    # One row per donor, for a card in the board's Donated column (they may never have been contacted).
    by_donor: dict[str, dict] = {}
    for r in rows:
        donor = donors.get(r["constituent_id"])
        if donor is None:
            continue
        held = by_donor.get(r["constituent_id"])
        if held is None:
            by_donor[r["constituent_id"]] = {
                "constituent_id": r["constituent_id"], "display_name": donor["display_name"],
                "constituent_type": donor["constituent_type"], "kind": donor["kind"],
                "phone": donor.get("phone"), "email": donor.get("email"),
                "hasPhone": donor.get("has_phone"), "hasEmail": donor.get("has_email"),
                "giftDate": r["gift_date"], "givenSince": r["amount"], "giftCount": 1,
                "bigGift": r["forCeo"], "thanked": r["thanked"], "wasContacted": r["wasContacted"],
                "doNotSolicit": donor.get("do_not_solicit") is True,
            }
        else:
            held["giftDate"] = max(held["giftDate"], r["gift_date"])
            held["givenSince"] = round(held["givenSince"] + r["amount"], 2)
            held["giftCount"] += 1
            held["bigGift"] = held["bigGift"] or r["forCeo"]
            held["thanked"] = held["thanked"] and r["thanked"]
            held["wasContacted"] = held["wasContacted"] or r["wasContacted"]
    return {"newGifts": rows[:MAX_LISTED], "newGiftsSummary": summary, "newGiftDonors": list(by_donor.values())}
