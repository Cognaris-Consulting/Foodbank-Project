"""The three lists from docs/plan.md, ranked by the two-value formula. Pure: data and settings in, lists out.

    Priority = Likelihood x Size / 100        (the scoring itself is in two_value.py)

This Python engine is the only source of truth for the ranking. The older TypeScript formula in src/lib/logic is
not kept in step with it, and no test compares the two.

"Today" is the computer's date unless the settings carry a fixed asOf (for tests, or "show the list as of").
Words from the export (gift types, contact types, outcomes) are read through the reader's canonical kinds
(data/vocab.py), never by matching exact phrases, so a real export's own wording works.
"""

from __future__ import annotations

import bisect
import math
from collections import defaultdict
from datetime import date, timedelta

from data import vocab
from data.files import DonorData

DEFAULT_SETTINGS = {
    # "today" (or no asOf at all) means the computer's date. A fixed YYYY-MM-DD shows the list as of that day.
    "asOf": "today",
    # Days a donor is left alone after a contact that reached them, or after an email or letter.
    "quietDays": 30,
    # Days a donor is left alone after a try that did not reach them (no answer, voicemail).
    "shortQuietDays": 7,
    "thankMinAmount": 100,
    "thankAfterDays": 5,
    # Thank first lists only gifts from this many days back. Older unthanked gifts are counted, not listed:
    # a gift from years ago that was never marked thanked is a records question, not a thank-you call.
    "thankWithinDays": 90,
    "listSize": 20,
    "topCount": 10,  # how many cards the screen marks as "top"; passed through, not used for the ranking
    "organizationSlots": 3,
    "newDonorSlots": 2,
    "steps": ["To contact", "Contacted", "Responded", "Donated", "Thanked"],
    # After a gift, a donor is left alone for six months: not asked again, and not put back on a list.
    # A failed monthly card and a first gift are not asks (fix the card; welcome them), so they still show.
    "restDaysAfterGift": 183,
    # "priority" (Likelihood x Size, the default) or "expected_value" (chance x likely gift; unknowns last).
    "orderBy": "priority",
    # A new gift this size or more is marked for a thank-you call from the CEO (newGifts, forCeo).
    "bigGiftAmount": 1000,
    # The two-value formula's category weights. Each is a slider.
    "weights": {"givingHabit": 40, "timing": 35, "connection": 25, "pastGiving": 60, "capacity": 40},
}

# Which connection note is named in the reason line when a donor has several: the first in this order.
# Display order only; it has no effect on the ranking.
NOTE_ORDER = {
    "plannedGiftVehicle": 0.2, "openPledge": 0.15, "warehouseTour": 0.15, "volunteerMany": 0.15, "events": 0.1,
    "goodContact": 0.1, "foodDrive": 0.1, "yearsInARow": 0.1, "usualMonthNow": 0.1, "volunteerSome": 0.08, "givingUp": 0.05,
}
MONTHLY_STILL_ARRIVING_DAYS = 45
# Contacts that start a quiet period. Events and "other" (tasks, notes) do not: nobody asked the donor anything.
OUTREACH_KINDS = ("call", "meeting", "tour", "email", "mail")
# Outcome words that mean a good conversation (matched loosely, as whole words).
GOOD_WORDS = ("good", "interested", "will give", "asked for", "positive", "pledged", "agreed", "updated", "wants", "promised")
# Gift kinds that are not money received: a food drive, a promise, a cancelled promise, money given back.
NOT_MONEY_KINDS = ("in_kind", "pledge", "write_off", "refund")
# Methods that suggest the means to give more, shown in plain words.
CAPACITY_METHODS = {"stock": "stock", "daf": "a donor-advised fund", "workplace": "workplace giving"}
OLD_CAPACITY_TEXT = {"stock": "stock", "daf grant": "daf", "workplace giving": "workplace"}
# A chance is shown only from at least this many similar donors. Under SHOW_RANGE_BELOW a range comes with it.
MIN_SIMILAR = 50
SHOW_RANGE_BELOW = 100
# The chance needs this much gift history before the look-back date (a year before today): one full year, so the
# "gave last fiscal year or not" fact can be known on that date. With more history the figure rests on more.
CHANCE_HISTORY_DAYS = 365
LOOK_AHEAD_DAYS = 365
NEW_DONOR_DAYS = 90
FOLLOW_UP_DAYS = 60
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

# ----------------------------------------------------------------------- dates


def _d(iso: str) -> date:
    return date(int(iso[:4]), int(iso[5:7]), int(iso[8:10]))


def today_iso() -> str:
    """The computer's date. One place, so tests can stand on a fixed day."""
    return date.today().isoformat()


def days_between(a: str, b: str) -> int:
    return (_d(b) - _d(a)).days


def add_days(iso: str, n: int) -> str:
    return (_d(iso) + timedelta(days=n)).isoformat()


def add_years(iso: str, n: int) -> str:
    y = int(iso[:4]) + n
    md = iso[5:]
    leap = (y % 4 == 0 and y % 100 != 0) or y % 400 == 0
    return f"{y}-{'02-28' if md == '02-29' and not leap else md}"


def month_of(iso: str) -> int:
    return int(iso[5:7])


def fiscal_year_of(iso: str) -> int:
    return int(iso[:4]) + (1 if month_of(iso) >= 7 else 0)


def fiscal_month_position(month: int) -> int:
    return month - 6 if month >= 7 else month + 6


def short_date(iso: str) -> str:
    return f"{MONTHS[month_of(iso) - 1][:3]} {int(iso[8:10])}, {iso[:4]}"


def js_round(x: float) -> int:
    """Rounds halves up (2.5 -> 3), as people expect."""
    return math.floor(x + 0.5)


def dollars(amount: float) -> str:
    return f"${amount:,.0f}" if abs(amount - round(amount)) < 0.005 else f"${amount:,.2f}"


def _iso_or_none(value) -> str | None:
    try:
        if isinstance(value, str) and len(value) == 10 and _d(value).isoformat() == value:
            return value
    except (ValueError, TypeError):
        pass
    return None


def resolve_as_of(value, today: str | None = None) -> tuple[str, bool, str | None]:
    """(the date the lists are worked out for, is it today?, a warning or None).

    No date, or "today", means the computer's date. A fixed date in the past is kept ("show the list as of").
    A date that cannot be read, or one after today, becomes today's date, with a plain warning."""
    today = today or today_iso()
    if value is None or (isinstance(value, str) and value.strip().lower() in ("", "today")):
        return today, True, None
    fixed = _iso_or_none(value)
    if fixed is None:
        return today, True, f'The date "{str(value)[:40]}" in the settings could not be read, so today\'s date was used.'
    if fixed > today:
        return today, True, f"The date {fixed} in the settings is after today, so today's date was used."
    return fixed, fixed == today, None


# ---------------------------------------------------------------- gift stats


def is_money(g: dict) -> bool:
    """Money received: not a food drive, a pledge, a write-off or a refund."""
    return g["amount"] > 0 and g.get("kind") not in NOT_MONEY_KINDS and g.get("counts_as_money", True) is not False


def _capacity_method(g: dict) -> str | None:
    method = g.get("method")
    if method in CAPACITY_METHODS:
        return method
    return OLD_CAPACITY_TEXT.get(str(g.get("payment_method") or "").strip().lower())


def _empty_stats() -> dict:
    return {"cashByFy": defaultdict(float), "countByFy": defaultdict(int), "cashGiftCount": 0, "firstCashDate": None,
            "lastCash": None, "usualMonth": None, "lastRecurringDate": None, "capacityMethods": [], "lastInKindDate": None,
            "firstCashAmount": None, "askGifts": [], "moneyGifts": [], "cashDates": [], "largestCash": 0.0,
            "lastSponsorOrDrive": None, "refunded": 0.0, "_months": [0] * 13}


NO_GIFTS = _empty_stats()


def sorted_gifts(gifts: list[dict]) -> list[dict]:
    return sorted(gifts, key=lambda g: (g["gift_date"], g["gift_id"]))


def gift_stats_by_donor(gifts: list[dict], as_of: str, presorted: bool = False) -> dict[str, dict]:
    """One pass over the gifts on or before as_of, so the same code can look a year back.
    Pledges and write-offs are promises, not money, and are skipped. A refund is taken off that fiscal year's giving."""
    ordered = gifts if presorted else sorted_gifts(gifts)
    stats: dict[str, dict] = {}
    for g in ordered:
        if g["gift_date"] > as_of:
            if presorted:
                break
            continue
        kind = g.get("kind")
        if kind in ("pledge", "write_off"):
            continue
        s = stats.get(g["constituent_id"])
        if s is None:
            s = stats[g["constituent_id"]] = _empty_stats()
        if kind == "in_kind":
            s["lastInKindDate"] = g["gift_date"]
            s["lastSponsorOrDrive"] = g["gift_date"]
            continue
        if kind == "refund" or g["amount"] < 0:
            s["cashByFy"][fiscal_year_of(g["gift_date"])] -= abs(g["amount"])
            s["refunded"] += abs(g["amount"])
            continue
        if not is_money(g):
            continue
        fy = fiscal_year_of(g["gift_date"])
        s["cashByFy"][fy] += g["amount"]
        s["countByFy"][fy] += 1
        s["cashGiftCount"] += 1
        if s["firstCashDate"] is None:
            s["firstCashDate"] = g["gift_date"]
            s["firstCashAmount"] = g["amount"]
        s["lastCash"] = {"date": g["gift_date"], "amount": g["amount"]}
        s["cashDates"].append(g["gift_date"])
        s["moneyGifts"].append(g["amount"])
        s["largestCash"] = max(s["largestCash"], g["amount"])
        if kind == "sponsorship":
            s["lastSponsorOrDrive"] = g["gift_date"]
        if kind == "recurring":
            s["lastRecurringDate"] = g["gift_date"]
        else:
            s["_months"][month_of(g["gift_date"])] += 1
        method = _capacity_method(g)
        if method and CAPACITY_METHODS[method] not in s["capacityMethods"]:
            s["capacityMethods"].append(CAPACITY_METHODS[method])
        if kind in ("one_time", "sponsorship", "grant"):
            s["askGifts"].append(g["amount"])
    for s in stats.values():
        best = 0
        for month in range(1, 13):
            # On a tie the later month in the calendar year wins: most giving here is at year end.
            if s["_months"][month] > 0 and s["_months"][month] >= s["_months"][best]:
                best = month
        s["usualMonth"] = best or None
    return stats


def position(s: dict, as_of: str) -> dict:
    fy = fiscal_year_of(as_of)
    gave = lambda year: s["cashByFy"].get(year, 0) > 0  # noqa: E731
    return {"fy": fy, "gaveThis": gave(fy), "gaveLast": gave(fy - 1), "gaveBefore": gave(fy - 2)}


def yearly_value(s: dict, as_of: str, monthly_amount: float | None, monthly_status: str | None = "Active") -> float:
    """Average given per fiscal year in the years they gave. A monthly gift counts as 12 months of it,
    but only while it is active or its card has failed (that is the value at stake), not once the donor ended it."""
    fy = fiscal_year_of(as_of)
    past = [total for year, total in s["cashByFy"].items() if year < fy and total > 0]
    average = sum(past) / len(past) if past else max(0.0, s["cashByFy"].get(fy, 0))
    counts = monthly_status in ("Active", "Card failed")
    monthly = monthly_amount * 12 if counts and monthly_amount and monthly_amount > 0 else 0
    return max(average, monthly)


def years_in_a_row(s: dict, as_of: str) -> int:
    p = position(s, as_of)
    year = p["fy"] if p["gaveThis"] else p["fy"] - 1
    count = 0
    while s["cashByFy"].get(year, 0) > 0:
        count += 1
        year -= 1
    return count


def trend(s: dict, as_of: str) -> str | None:
    fy = fiscal_year_of(as_of)
    last = s["cashByFy"].get(fy - 1, 0)
    before = [v for v in (s["cashByFy"].get(fy - 2, 0), s["cashByFy"].get(fy - 3, 0)) if v > 0]
    if last <= 0 or not before:
        return None
    base = sum(before) / len(before)
    return "up" if last > base * 1.15 else "down" if last < base * 0.85 else "flat"


def _median(values: list[float]) -> float | None:
    if not values:
        return None
    v = sorted(values)
    mid = len(v) // 2
    return v[mid] if len(v) % 2 == 1 else (v[mid - 1] + v[mid]) / 2


def likely_gift_of(s: dict) -> float | None:
    """The middle of their one-time, sponsorship and grant gifts; with none of those, the middle of all their money gifts."""
    return _median(s["askGifts"]) if s["askGifts"] else _median(s["moneyGifts"])


# ------------------------------------------------------------ chance of giving
#
# "Similar donors" are found by fixed facts about giving that do not depend on the sliders. The chance is the share
# of them who, standing on the same date a year earlier, gave in the following 12 months. The look-back uses only
# gifts dated on or before that day, so nothing from the year being counted leaks in.

STATUS_TEXT = {
    "new": "made a first gift in the last 90 days",
    "this_year": "had already given this fiscal year",
    "last_year": "gave last fiscal year, nothing yet that year",
    "earlier": "last gave more than a fiscal year before",
}
_LEVELS = (5, 4, 3, 2, 1, 0)  # how many of the facts below must match, finest first


def giving_group(s: dict, when: str) -> tuple:
    """(status, monthly, years of giving, several gifts, usual month ahead): facts about giving on `when`."""
    p = position(s, when)
    new = s["firstCashDate"] is not None and 0 <= days_between(s["firstCashDate"], when) <= NEW_DONOR_DAYS
    status = "new" if new else "this_year" if p["gaveThis"] else "last_year" if p["gaveLast"] else "earlier"
    monthly = s["lastRecurringDate"] is not None and days_between(s["lastRecurringDate"], when) <= MONTHLY_STILL_ARRIVING_DAYS
    years = min(3, sum(1 for total in s["cashByFy"].values() if total > 0))
    several = s["cashGiftCount"] > 1
    ahead = s["usualMonth"] is not None and fiscal_month_position(s["usualMonth"]) >= fiscal_month_position(month_of(when))
    return (status, monthly, years, several, ahead)


def _basis(key: tuple, level: int) -> str:
    status, monthly, years, several, ahead = key
    parts = []
    if level >= 1:
        parts.append(STATUS_TEXT[status])
    if level >= 2:
        parts.append("giving monthly" if monthly else "not giving monthly")
    if level >= 3:
        parts.append({1: "gave in one fiscal year", 2: "gave in two fiscal years", 3: "gave in three or more fiscal years"}[years])
    if level >= 4:
        parts.append("more than one gift on record" if several else "one gift on record")
    if level >= 5:
        parts.append("usual giving month still ahead" if ahead else "usual giving month already past")
    return "; ".join(parts) if parts else "had given at least once before"


_FRACTIONS = [(1, 10), (1, 5), (1, 4), (1, 3), (2, 5), (1, 2), (3, 5), (2, 3), (3, 4), (4, 5), (9, 10)]


def in_words(percent: float) -> str:
    """'about 2 in 3' for 67%. Plain words the card can show."""
    if percent < 5:
        return "fewer than 1 in 20"
    if percent > 95:
        return "nearly all"
    top, bottom = min(_FRACTIONS, key=lambda f: (abs(100 * f[0] / f[1] - percent), f[1]))
    return f"about {top} in {bottom}"


def wilson(gave: int, total: int, z: float = 1.96) -> tuple[int, int]:
    """A 95% range for a share counted from `total` donors, in whole percent."""
    p = gave / total
    centre = (p + z * z / (2 * total)) / (1 + z * z / total)
    spread = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / (1 + z * z / total)
    return max(0, math.floor(100 * (centre - spread))), min(100, math.ceil(100 * (centre + spread)))


class ChanceTable:
    """What similar donors did: on the same date a year earlier, who gave in the following 12 months."""

    def __init__(self, ordered_gifts: list[dict], as_of: str):
        self.then = add_years(as_of, -1)
        self.as_of = as_of
        money = [g for g in ordered_gifts if is_money(g)]
        earliest = money[0]["gift_date"] if money else None
        self.available = earliest is not None and days_between(earliest, self.then) >= CHANCE_HISTORY_DAYS
        if earliest is None:
            self.why = "There are no gifts in the files, so the chance of giving cannot be worked out."
        elif not self.available:
            self.why = (f"The chance of giving cannot be worked out yet. It needs at least one full year of gifts before "
                        f"{short_date(self.then)}, and the file starts {short_date(earliest)}.")
        else:
            self.why = None
        # How much gift history the figure rests on, in plain words (said in every chance text).
        self.history_years = round(days_between(earliest, self.then) / 365.25, 1) if self.available else None
        self.history_text = (f"It rests on {self.history_years:g} years of gifts before that date."
                             if self.history_years is not None else None)
        self.counts: list[dict[tuple, list[int]]] = [defaultdict(lambda: [0, 0]) for _ in range(6)]
        # Donors in their first year of giving on the look-back date: the group a donor who had not yet given on
        # that date is compared with. Never compared with donors who "had given before".
        self.first_year = [0, 0]
        if not self.available:
            return
        gave_after = {g["constituent_id"] for g in money if self.then < g["gift_date"] <= as_of}
        for cid, s in gift_stats_by_donor(ordered_gifts, self.then, presorted=True).items():
            if s["lastCash"] is None:
                continue
            key = giving_group(s, self.then)
            gave = cid in gave_after
            for level in range(6):
                cell = self.counts[level][key[:level]]
                cell[0] += gave
                cell[1] += 1
            if days_between(s["firstCashDate"], self.then) < 365:
                self.first_year[0] += gave
                self.first_year[1] += 1

    def status(self) -> dict:
        return {"available": self.available, "why": self.why, "lookBackDate": self.then, "windowEnd": self.as_of,
                "window": "the following 12 months", "minimumGroup": MIN_SIMILAR, "historyYears": self.history_years}

    def _figure(self, gave: int, total: int, basis: str, group: str) -> dict:
        percent = js_round(100 * gave / total)
        low, high = wilson(gave, total) if total < SHOW_RANGE_BELOW else (None, None)
        words = in_words(100 * gave / total)
        spread = f", likely between {low}% and {high}%" if low is not None else ""
        return {
            "percent": percent, "lowPercent": low, "highPercent": high, "similarCount": total, "gaveCount": gave,
            "inWords": words, "basis": basis, "group": group, "lookBackDate": self.then, "window": "the following 12 months",
            "historyYears": self.history_years,
            "text": (f"{words[0].upper() + words[1:]} similar donors gave in the 12 months after {short_date(self.then)} "
                     f"({gave} of {total}{spread}). Similar means: on that date they {basis}. {self.history_text} "
                     "A count of what happened, not a promise about this donor."),
        }

    def chance(self, s: dict, when: str) -> dict | None:
        """The figure for one donor, or None. A donor who had not given by the look-back date is compared only with
        donors who were in their first year of giving then ("new"), never with donors who had given before."""
        if not self.available or s["lastCash"] is None:
            return None
        if s["firstCashDate"] > self.then:
            gave, total = self.first_year
            if total < MIN_SIMILAR:
                return None
            return self._figure(gave, total, "had made their first gift within the 12 months before", "new")
        key = giving_group(s, when)
        for level in _LEVELS:  # widen the group until there are enough similar donors to count
            gave, total = self.counts[level].get(key[:level], (0, 0))
            if total >= MIN_SIMILAR:
                return self._figure(gave, total, _basis(key, level), "similar")
        return None


# ------------------------------------------------------------------- contacts

CHANNEL_KIND = {"called": "call", "emailed": "email", "mailed": "mail"}
CHANNEL_TEXT = {"called": "Phone call", "emailed": "Email", "mailed": "Letter"}
RESULT_REACHED = {"spoke": True, "no_answer": False, "left_voicemail": False, "promised": True}
# "Promised a gift", not "will give": the export's "will give at year end" wording has its own follow-up date.
RESULT_TEXT = {"spoke": "Spoke", "no_answer": "No answer", "left_voicemail": "Left voicemail", "promised": "Promised a gift"}


def _normal_contact(c: dict) -> dict:
    """A contact row with contact_kind and reached, worked out from its words if the row came without them."""
    if "contact_kind" in c and "reached" in c:
        return c
    kind = c.get("contact_kind") or vocab.contact_kind(c.get("contact_type") or "")[0]
    reached = c["reached"] if "reached" in c else vocab.reached(c.get("outcome") or "", kind)
    return {**c, "contact_kind": kind, "reached": reached}


def contacts_from_activities(activities: list[dict] | None) -> list[dict]:
    """The board's own activity log as contact rows. A card moved with no call, email or letter is not a contact.
    The notes text is never used."""
    rows = []
    for a in activities or []:
        if not isinstance(a, dict):
            continue
        promised = a.get("result") == "promised"
        # A promise logged without a channel is still a promise (kept as an "other" contact: it starts no quiet period).
        if a.get("channel") not in CHANNEL_KIND and not promised:
            continue
        when, cid = _iso_or_none(a.get("date")), a.get("constituent_id")
        if when is None or not isinstance(cid, str) or not cid.strip():
            continue
        channel, result = a.get("channel"), a.get("result")
        kind = CHANNEL_KIND.get(channel, "other")
        thanks = "thank" in str(a.get("step") or "").lower()
        label = CHANNEL_TEXT.get(channel, "Promise")
        row = {
            "date": when, "constituent_id": " ".join(cid.split()).upper(), "staff_role": "",
            "contact_type": ("Thank-you " + label.lower()) if thanks else label,
            "outcome": RESULT_TEXT.get(result, ""), "contact_kind": kind, "reached": RESULT_REACHED.get(result),
            # For the model: a thank-you is not outreach.
            "kind": f"thank-you {kind}" if thanks else kind, "source": "board",
        }
        if promised:
            row["promise"] = True
            row["follow_up_on"] = _iso_or_none(a.get("follow_up_on"))
        rows.append(row)
    return rows


def merge_contacts(export_contacts: list[dict], activities: list[dict] | None) -> list[dict]:
    """The export's contact log plus the board's activity log. A contact in both (same donor, day and kind)
    counts once; if only one of them says whether the donor was reached, that answer is kept."""
    merged = []
    seen: dict[tuple, int] = {}
    for c in export_contacts:
        row = {**_normal_contact(c), "source": c.get("source", "export")}
        # For the model: a thank-you call or letter follows a gift and is not outreach.
        thanks = any(w in str(c.get("contact_type") or "").lower() for w in ("thank", "acknowledg", "receipt"))
        row.setdefault("kind", f"thank-you {row['contact_kind']}" if thanks else row["contact_kind"])
        seen.setdefault((row["constituent_id"], row["date"], row["contact_kind"]), len(merged))
        merged.append(row)
    for row in contacts_from_activities(activities):
        at = seen.get((row["constituent_id"], row["date"], row["contact_kind"]))
        if at is not None:
            if merged[at]["reached"] is None and row["reached"] is not None:
                merged[at] = {**merged[at], "reached": row["reached"]}
            if row.get("promise"):  # the board's promise and its follow-up date are kept
                merged[at] = {**merged[at], "promise": True, "follow_up_on": row["follow_up_on"]}
            continue
        seen[(row["constituent_id"], row["date"], row["contact_kind"])] = len(merged)
        merged.append(row)
    return merged


def _has_words(outcome: str, phrases) -> bool:
    w = vocab.words(outcome)
    return any(f" {p} " in w for p in phrases)


def contact_facts_by_donor(contacts: list[dict], as_of: str, quiet_days: int = 30, short_quiet_days: int = 7) -> dict[str, dict]:
    """What the contact history says about each donor on as_of. `quietUntil` is the last day of the quiet period:
    the full one after a contact that reached them (or an email or letter), the short one after a try that did not."""
    year_ago = add_years(as_of, -1)
    short = min(short_quiet_days, quiet_days)
    facts: dict[str, dict] = {}
    for c in sorted((_normal_contact(c) for c in contacts if c["date"] <= as_of), key=lambda c: c["date"]):
        f = facts.setdefault(c["constituent_id"], {"last": None, "lastReal": None, "quietUntil": None, "quietReason": None,
                                                    "tourInLastYear": False, "goodContactInLastYear": False,
                                                    "lastPledgeDate": None, "strongOutcomeInLastYear": None,
                                                    "count": 0, "countLastYear": 0, "reached": 0, "tried": 0})
        kind, reached, outcome = c["contact_kind"], c["reached"], c.get("outcome") or ""
        f["last"] = c
        f["count"] += 1
        if c["date"] > year_ago:
            f["countLastYear"] += 1
        if kind in ("call", "email", "mail"):
            f["tried"] += 1
            f["reached"] += reached is True
        if kind in OUTREACH_KINDS:
            f["lastReal"] = c
            days = short if reached is False else quiet_days
            until = add_days(c["date"], days)
            if f["quietUntil"] is None or until >= f["quietUntil"]:
                f["quietUntil"], f["quietReason"] = until, ("tried" if reached is False else "reached")
        if c["date"] > year_ago:
            if kind == "tour":
                f["tourInLastYear"] = True
            if reached is not False and _has_words(outcome, GOOD_WORDS):
                f["goodContactInLastYear"] = True
            if _has_words(outcome, ("will give",)):
                f["lastPledgeDate"] = c["date"]
                f["strongOutcomeInLastYear"] = "Said they will give at year end"
            elif _has_words(outcome, ("asked for a tour", "wants a tour")) and f["strongOutcomeInLastYear"] is None:
                f["strongOutcomeInLastYear"] = "Asked for a tour"
    return facts


# ------------------------------------------------------------------- helpers


def next_step_for(d: dict) -> str:
    return "call" if d["has_phone"] is True else "email" if d["has_email"] is True else "card"


def donor_facts(d: dict, s: dict, c: dict | None, as_of: str) -> list[dict]:
    """Plain facts about one donor, worked out from the files already loaded (nothing new is collected).
    Each is {"label", "value"}; a fact with nothing to say is left out."""
    out: list[dict] = []

    def add(label: str, value) -> None:
        if value not in (None, "", 0):
            out.append({"label": label, "value": str(value)})

    fy = fiscal_year_of(as_of)
    count = s["cashGiftCount"]
    total = sum(s["moneyGifts"])
    if s["firstCashDate"]:
        years = days_between(s["firstCashDate"], as_of) / 365.25
        add("Giving since", f"{short_date(s['firstCashDate'])} ({years:.1f} years)" if years >= 1 else short_date(s["firstCashDate"]))
    add("Gifts on record", count)
    year_ago = add_years(as_of, -1)
    add("Gifts in the last 12 months", len(s["cashDates"]) - bisect.bisect_right(s["cashDates"], year_ago))
    add("Given this fiscal year", dollars(s["cashByFy"].get(fy, 0)) if s["cashByFy"].get(fy, 0) > 0 else None)
    add("Given last fiscal year", dollars(s["cashByFy"].get(fy - 1, 0)) if s["cashByFy"].get(fy - 1, 0) > 0 else None)
    last, before = s["cashByFy"].get(fy - 1, 0), s["cashByFy"].get(fy - 2, 0)
    if last > 0 and before > 0:
        change = js_round((last - before) / before * 100)
        add("Last year against the year before", "about the same" if abs(change) < 5 else f"{'up' if change > 0 else 'down'} {abs(change)}%")
    add("Total on record", dollars(total) if total else None)
    add("Refunded", dollars(s["refunded"]) if s["refunded"] else None)
    add("Average gift", dollars(js_round(total / count)) if count else None)
    typical = _median(s["askGifts"])
    add("Typical one-time gift", dollars(typical) if typical else None)
    add("Largest gift", dollars(s["largestCash"]) if s["largestCash"] else None)
    if s["lastCash"]:
        days = days_between(s["lastCash"]["date"], as_of)
        add("Last gift", f"{dollars(s['lastCash']['amount'])} on {short_date(s['lastCash']['date'])} ({days} days ago)")
    one_time = sorted(set(s["cashDates"]))
    gaps = sorted(days_between(a, b) for a, b in zip(one_time, one_time[1:]))
    if len(gaps) >= 2:
        gap = gaps[len(gaps) // 2]
        add("Usual time between gifts", f"about {js_round(gap / 30.4)} months" if gap >= 45 else f"about {gap} days")
    add("Usual giving month", MONTHS[s["usualMonth"] - 1] if s["usualMonth"] else None)
    row = years_in_a_row(s, as_of)
    add("Years in a row", row if row >= 2 else None)
    if d.get("monthly_status"):
        amount = f", {dollars(d['monthly_amount'])} a month" if d.get("monthly_amount") else ""
        add("Monthly gift", f"{d['monthly_status']}{amount}")
    add("Has given through", ", ".join(s["capacityMethods"]) if s["capacityMethods"] else None)
    add("Last food drive or sponsorship", short_date(s["lastSponsorOrDrive"]) if s["lastSponsorOrDrive"] else None)
    add("Giving society", d.get("giving_society_fy26"))
    if c:
        add("Contacts on record", c["count"])
        add("Contacts in the last 12 months", c["countLastYear"])
        if c["tried"]:
            add("Reached when contacted", f"{c['reached']} of {c['tried']} calls, emails and letters")
        if c["last"]:
            outcome = f": {c['last']['outcome'].lower()}" if c["last"].get("outcome") else ""
            add("Last contact", f"{c['last']['contact_type'] or 'Contact'} on {short_date(c['last']['date'])} ({days_between(c['last']['date'], as_of)} days ago){outcome}")
    else:
        out.append({"label": "Contacts on record", "value": "none"})
    add("Volunteer hours, last 12 months", js_round(d["volunteer_hours_last_12_mo"]) if d.get("volunteer_hours_last_12_mo") else None)
    add("Events attended", len(d.get("events_attended") or []))
    ways = [w for w, has in (("phone", d.get("has_phone")), ("email", d.get("has_email"))) if has]
    add("Can be reached by", " and ".join(ways) if ways else "mail only")
    add("Assigned to", d.get("assigned_to"))
    return out


def _top_tenth(values: dict[str, float]) -> tuple[float | None, float | None]:
    """(the amount where the top tenth of the group starts, the largest amount in the group)."""
    positive = sorted(v for v in values.values() if v > 0)
    if len(positive) < 10:
        return None, None
    return positive[min(len(positive) - 1, int(len(positive) * 0.9))], positive[-1]


def percentiles(values: dict[str, float]) -> dict[str, int]:
    positive = sorted(v for v in values.values() if v > 0)
    n = len(positive)
    result = {}
    for cid, v in values.items():
        if v <= 0 or n == 0:
            result[cid] = 0
            continue
        below = bisect.bisect_left(positive, v)
        above = bisect.bisect_right(positive, v)
        result[cid] = 100 if n == 1 else js_round(100 * (below + (above - below - 1) / 2) / (n - 1))
    return result


def _round_ask(amount: float) -> int:
    step = 5 if amount < 100 else 25 if amount < 1000 else 100 if amount < 10000 else 500
    return max(step, js_round(amount / step) * step)


def suggested_ask(s: dict, situation: str) -> dict | None:
    """A starting point for a conversation, from past one-time, sponsorship and grant gifts (or, with none of those,
    all money gifts). Not a prediction."""
    # A failed card is fixed, and a brand-new donor is welcomed: neither is asked for an amount.
    if situation in ("card_failed", "first_gift_this_season"):
        return None
    gifts = sorted(s["askGifts"] or s["moneyGifts"])
    if not gifts:
        return None
    typical = _median(gifts)
    basis = (f"Based on one gift of {dollars(typical)}." if len(gifts) == 1
             else f"Usually gives {dollars(typical)}. Largest gift {dollars(gifts[-1])}.")
    return {"low": _round_ask(typical), "high": _round_ask(typical * 1.5), "basis": basis}


def _capacity_notes(s: dict, row: dict | None, d: dict) -> list[dict]:
    notes = []

    def add(label: str, order: float, invented: bool):
        notes.append({"group": "capacity", "label": label, "boost": order, "invented": invented})

    if s["capacityMethods"]:
        add(f"Has given through {', '.join(s['capacityMethods'])}", NOTE_ORDER["plannedGiftVehicle"], False)
    if not row:
        return notes
    if row["match_confidence"] in ("high", "medium"):
        if row["home_value_band"] and row["home_value_band"] not in ("under_200k", "200k_400k"):
            add(f"Home value band {row['home_value_band'].replace('_', ' ')}", 0.1, True)
        if row["years_in_home_band"] in ("10_19", "20_plus"):
            add(f"In the home {row['years_in_home_band'].replace('_', ' ')} years", 0.04, True)
        if row["property_count"] is not None and row["property_count"] >= 2:
            add(f"{row['property_count']} properties", 0.1, True)
        if row["large_land"] is True:
            add("Large land (10 acres or more)", 0.1, True)
    if d["constituent_type"] == "Foundation":
        if row["foundation_assets_band"] and row["foundation_assets_band"] != "under_1m":
            add(f"Foundation assets {row['foundation_assets_band'].replace('_', ' ')}", 0.2, True)
        if row["foundation_grants_band"] and row["foundation_grants_band"] != "under_50k":
            add(f"Foundation grants paid {row['foundation_grants_band'].replace('_', ' ')}", 0.1, True)
    return notes


def _connection_notes(d: dict, s: dict, c: dict | None, as_of: str) -> list[dict]:
    notes = []

    def add(group: str, label: str, key: str):
        notes.append({"group": group, "label": label, "boost": NOTE_ORDER[key], "invented": False})

    hours = d["volunteer_hours_last_12_mo"] or 0
    hours_text = f"{hours:g}"
    pledge = c["lastPledgeDate"] if c else None
    if pledge and (s["lastCash"] is None or s["lastCash"]["date"] <= pledge):
        add("connection", f"Said on {short_date(pledge)} they will give at year end; no gift since", "openPledge")
    if c and c["tourInLastYear"]:
        add("connection", "Toured the warehouse in the last 12 months", "warehouseTour")
    if hours >= 12:
        add("connection", f"Volunteered {hours_text} hours in the last 12 months", "volunteerMany")
    elif hours > 0:
        add("connection", f"Volunteered {hours_text} hours in the last 12 months", "volunteerSome")
    events = len(d["events_attended"])
    if events:
        add("connection", f"Came to {events} event{'s' if events > 1 else ''}", "events")
    if c and c["goodContactInLastYear"]:
        add("connection", "A good contact in the last 12 months", "goodContact")
    if s["lastInKindDate"] is not None and s["lastInKindDate"] > add_years(as_of, -1):
        add("connection", "Ran a food drive in the last 12 months", "foodDrive")

    row = years_in_a_row(s, as_of)
    if row >= 3:
        add("momentum", f"Has given {row} fiscal years in a row", "yearsInARow")
    if trend(s, as_of) == "up":
        add("momentum", "Giving is up on the two years before", "givingUp")
    if s["usualMonth"] is not None:
        now = month_of(as_of)
        if s["usualMonth"] in (now, now % 12 + 1):
            add("momentum", f"Usually gives in {MONTHS[s['usualMonth'] - 1]}", "usualMonthNow")
    return notes


def _best_connection(notes: list[dict]) -> str | None:
    best = sorted((n for n in notes if n["group"] == "connection"), key=lambda n: -n["boost"])
    return best[0]["label"] if best else None


def _reason(situation: str, d: dict, s: dict, as_of: str, check_status: bool, notes: list[dict]) -> str:
    last_year = s["cashByFy"].get(fiscal_year_of(as_of) - 1, 0)
    if situation == "card_failed":
        monthly = f" ({dollars(d['monthly_amount'])} a month)" if d["monthly_amount"] is not None else ""
        if check_status:
            text = f'Check status: marked "card failed"{monthly}, but a monthly gift arrived {short_date(s["lastRecurringDate"])}.'
        else:
            last = short_date(s["lastRecurringDate"]) if s["lastRecurringDate"] else "not on file"
            text = f"Monthly card failed{monthly}. Last monthly gift {last}."
    elif situation == "first_gift_this_season":
        text = f"First gift: {dollars(s['firstCashAmount'])} on {short_date(s['firstCashDate'])}. Welcome and thank them; no ask for six months."
    elif situation == "lapsed_longer":
        text = f"Last gave {dollars(s['lastCash']['amount'])} on {short_date(s['lastCash']['date'])}; nothing in the last two fiscal years."
    else:
        year_end = s["usualMonth"] is None or s["usualMonth"] >= 11
        lead = ("Year-end giver, nothing yet this year." if year_end
                else f"Usually gives in {MONTHS[s['usualMonth'] - 1]}; nothing yet this year.")
        first_year = s["firstCashDate"] is not None and fiscal_year_of(s["firstCashDate"]) == fiscal_year_of(as_of) - 1
        tail = "and gave the year before." if situation == "lapsed_two_years" else "their first year." if first_year else "but not the year before."
        joiner = " " if situation == "lapsed_two_years" else ", "
        text = f"{lead} Gave {dollars(last_year)} last year{joiner}{tail}"
        if check_status:
            text += " Check status: the monthly status and the gift records disagree."
    best = _best_connection(notes)
    if best:
        text += f" {best}."
    return text


def _is_directors(d: dict) -> bool:
    return d["constituent_type"] == "Foundation" or "director" in (d["assigned_to"] or "").lower()


# -------------------------------------------------------------------- lists


def build_thank_first(data: DonorData, settings: dict, older: list | None = None) -> list[dict]:
    """Gifts received from `thankAfterDays` to `thankWithinDays` days ago that are marked not thanked, newest first.
    Pledges (promises), write-offs, refunds and recurring-gift schedule rows (read as pledges) are never listed.
    `older`, if given, receives one entry per unthanked gift left out for being older than thankWithinDays."""
    as_of = settings["asOf"]
    within = settings.get("thankWithinDays", DEFAULT_SETTINGS["thankWithinDays"])
    donors = {d["constituent_id"]: d for d in data.donors}
    items = []
    for g in data.gifts:
        if g["acknowledged"] is not False or g["gift_date"] > as_of or g.get("kind") in ("refund", "write_off", "pledge") \
                or (g["amount"] <= 0 and g.get("kind") != "in_kind"):  # an in-kind gift often has no dollar value
            continue
        donor = donors.get(g["constituent_id"])
        if donor is None:
            continue
        in_kind = g["kind"] == "in_kind"
        if not in_kind and g["amount"] < settings["thankMinAmount"]:
            continue
        waiting = days_between(g["gift_date"], as_of)
        if waiting < settings["thankAfterDays"]:
            continue
        if waiting > within:
            if older is not None:
                older.append(g["gift_id"])
            continue
        if in_kind:
            # Only a gift the export calls a food drive is worded as one; any other in-kind gift is "In-kind gift".
            food_drive = "food drive" in " ".join(str(g.get("gift_type") or "").lower().replace("-", " ").split())
            what = ("Food drive" if food_drive else "In-kind gift") + (
                f" of {g['in_kind_pounds']:,} lb" if g["in_kind_pounds"] is not None else
                f" worth {dollars(g['amount'])}" if not food_drive and g["amount"] > 0 else "")
        else:
            what = dollars(g["amount"]) + (" monthly gift" if g["kind"] == "recurring" else " gift")
        thank_only = donor["do_not_solicit"] is True
        items.append({
            "constituent_id": donor["constituent_id"], "display_name": donor["display_name"],
            "constituent_type": donor["constituent_type"], "gift_id": g["gift_id"], "gift_date": g["gift_date"],
            "amount": g["amount"], "in_kind_pounds": g["in_kind_pounds"], "daysWaiting": waiting,
            "reason": f"{what} on {short_date(g['gift_date'])}, not thanked after {waiting} days.{' Thank only: do not ask for money.' if thank_only else ''}",
            "nextStep": next_step_for(donor), "thankOnly": thank_only,
            "phone": donor.get("phone"), "email": donor.get("email"),
        })
    return sorted(items, key=lambda t: (t["daysWaiting"], t["constituent_id"], t["gift_id"]))


def _clean_settings(settings: dict | None, default_weights: dict, today: str | None = None) -> tuple[dict, dict]:
    """Settings arrive from sliders and saved files. Anything unusable falls back to its default,
    so a bad value can never crash the ranking or quietly switch a category off.
    The returned settings carry `asOf` (a real date), `asOfIsToday` and `_warnings` (plain sentences)."""
    merged = {**DEFAULT_SETTINGS, **(settings or {})}

    def whole(key: str, low: int, high: int) -> int:
        value = merged.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or value in (float("inf"), float("-inf")):
            return DEFAULT_SETTINGS[key]
        return max(low, min(high, int(value)))

    merged["listSize"] = whole("listSize", 1, 500)
    merged["quietDays"] = whole("quietDays", -1, 3650)
    merged["shortQuietDays"] = whole("shortQuietDays", -1, 3650)
    merged["restDaysAfterGift"] = whole("restDaysAfterGift", 0, 3650)
    merged["thankAfterDays"] = whole("thankAfterDays", 0, 365)
    merged["thankWithinDays"] = whole("thankWithinDays", 1, 3650)
    merged["organizationSlots"] = whole("organizationSlots", 0, 500)
    merged["newDonorSlots"] = whole("newDonorSlots", 0, 500)
    amount = merged.get("thankMinAmount")
    if isinstance(amount, bool) or not isinstance(amount, (int, float)) or amount != amount or amount < 0:
        merged["thankMinAmount"] = DEFAULT_SETTINGS["thankMinAmount"]
    big = merged.get("bigGiftAmount")
    if isinstance(big, bool) or not isinstance(big, (int, float)) or big != big or big < 0 or big == float("inf"):
        merged["bigGiftAmount"] = DEFAULT_SETTINGS["bigGiftAmount"]
    if merged.get("orderBy") not in ("priority", "expected_value"):
        merged["orderBy"] = "priority"
    as_of, is_today, warning = resolve_as_of(merged.get("asOf"), today)
    merged["asOf"], merged["asOfIsToday"] = as_of, is_today
    merged["_warnings"] = [warning] if warning else []

    weights = dict(default_weights)
    given = merged.get("weights")
    if isinstance(given, dict):
        for key in weights:
            value = given.get(key)
            if not isinstance(value, bool) and isinstance(value, (int, float)) and value == value and 0 <= value <= 1000:
                weights[key] = float(value)
    # All three Likelihood weights (or both Size weights) at zero would score everyone 0: use the defaults for that value.
    for group in (("givingHabit", "timing", "connection"), ("pastGiving", "capacity")):
        if sum(weights[k] for k in group) <= 0:
            for k in group:
                weights[k] = float(default_weights[k])
    merged["weights"] = weights
    return merged, weights


def _order_key(order_by: str):
    # A promise whose follow-up date has come goes first, whatever the order: the donor said they would give.
    if order_by == "expected_value":
        # Unknown expected dollars go last, never counted as $0.
        return lambda r: (not r.get("promiseDue"), r["expectedValue"] is None, -(r["expectedValue"] or 0), -r["priority"],
                          -r["yearlyValue"], r["constituent_id"])
    return lambda r: (not r.get("promiseDue"), -r["priority"], -r["yearlyValue"], r["constituent_id"])


def build_call_lists(data: DonorData, settings: dict | None = None, contacts: list[dict] | None = None,
                     include_everyone: bool = False) -> dict:
    """The lists for one date. contacts: the contact history to use (merge_contacts(data.contacts, activity log));
    None means the export's contact log alone. include_everyone: also return "everyone", every listed donor plus
    those left off only for the quiet period (the board shows their cards in Contacted and Responded)."""
    from . import two_value as tv  # imported here because two_value uses the helpers above

    settings, weights = _clean_settings(settings, tv.DEFAULT_WEIGHTS)
    as_of = settings["asOf"]
    warnings = list(settings["_warnings"])
    capacity = {row["constituent_id"]: row for row in data.capacity}
    contact_rows = data.contacts if contacts is None else contacts
    ordered = sorted_gifts(data.gifts)

    future = [g["gift_date"] for g in ordered if g["gift_date"] > as_of]
    if future and settings["asOfIsToday"]:
        warnings.append(f"{len(future):,} gift(s) are dated after today (the latest {max(future)}); they were left out.")
    latest = max((g["gift_date"] for g in ordered if is_money(g) and g["gift_date"] <= as_of), default=None)
    if latest and settings["asOfIsToday"] and days_between(latest, as_of) > 45:
        warnings.append(f"The newest gift in the files is from {short_date(latest)}, {days_between(latest, as_of)} days ago. "
                        "If the export is old, gifts since then are missing: export again for an up-to-date list.")

    # ---- Likelihood and Size for every donor, using what is known on as_of. One pass.
    stats = gift_stats_by_donor(ordered, as_of, presorted=True)
    facts = contact_facts_by_donor(contact_rows, as_of, settings["quietDays"], settings["shortQuietDays"])
    raw: dict[str, dict[str, dict[str, float]]] = {k: {"person": {}, "organization": {}} for k in ("typical", "largest", "yearly")}
    for d in data.donors:
        s = stats.get(d["constituent_id"])
        if s is None or s["lastCash"] is None:
            continue
        typical = _median(s["askGifts"])
        if typical is not None:
            raw["typical"][d["kind"]][d["constituent_id"]] = typical
        raw["largest"][d["kind"]][d["constituent_id"]] = s["largestCash"]
        raw["yearly"][d["kind"]][d["constituent_id"]] = yearly_value(s, as_of, d["monthly_amount"], d["monthly_status"])
    # "Similar donors": people are compared with people, organizations with organizations.
    pct = {key: {kind: percentiles(values) for kind, values in by_kind.items()} for key, by_kind in raw.items()}
    tail = {key: {kind: _top_tenth(values) for kind, values in by_kind.items()} for key, by_kind in raw.items()}

    def place(key: str, kind: str, cid: str):
        if cid not in pct[key][kind]:
            return None
        return (pct[key][kind][cid], raw[key][kind][cid], *tail[key][kind])

    chances = ChanceTable(ordered, as_of)

    # Each donor's contacts and money gifts, oldest first, for the next step, the talking points and promises.
    from . import outreach
    contacts_by: dict[str, list[dict]] = defaultdict(list)
    for c in sorted((_normal_contact(c) for c in contact_rows if c["date"] <= as_of), key=lambda c: c["date"]):
        contacts_by[c["constituent_id"]].append(c)
    gifts_by: dict[str, list[dict]] = defaultdict(list)
    for g in ordered:
        if g["gift_date"] > as_of:
            break
        if is_money(g):
            gifts_by[g["constituent_id"]].append(g)
    promises = outreach.promises_by_donor([c for rows in contacts_by.values() for c in rows],
                                          {cid: st["cashDates"] for cid, st in stats.items()}, as_of)

    left_out = {"doNotSolicit": 0, "contactedRecently": 0, "gaveRecently": 0, "noSituation": 0, "waitingOnPromise": 0}
    solicit_unknown = 0
    scored, quiet_rows, gave_this_year, waiting = [], [], [], []
    fy_now = fiscal_year_of(as_of)
    rest_days = settings["restDaysAfterGift"]

    def row_for(d: dict, s: dict, c: dict | None, situation: str, cats: dict, likelihood: int, size: int, priority: float,
                reason: str, check_status: bool, notes: list[dict]) -> dict:
        cid = d["constituent_id"]
        chance = None if situation == "card_failed" else chances.chance(s, as_of)
        likely = likely_gift_of(s)
        likely_shown = _round_ask(likely) if likely is not None else None
        asks = situation not in ("card_failed", "first_gift_this_season")
        promise = promises.get(cid)
        step = outreach.next_step_detail(d, contacts_by.get(cid, []), s["lastCash"]["date"] if s["lastCash"] else None,
                                         promise, as_of)
        return {
            "constituent_id": cid, "display_name": d["display_name"], "constituent_type": d["constituent_type"],
            "phone": d.get("phone"), "email": d.get("email"), "kind": d["kind"], "rank": 0,
            "priority": priority, "likelihood": likelihood, "size": size, "categories": cats,
            "yearlyValue": js_round(raw["yearly"][d["kind"]].get(cid, 0.0)), "sizeAmongSimilar": pct["yearly"][d["kind"]].get(cid, 0),
            "situation": situation,
            # Read by the screen's older card view: the category scores as fractions. They do not affect the rank.
            "riskWeight": (cats["timing"]["score"] or 0) / 100,
            "capacityBoost": (cats["capacity"]["score"] or 0) / 100,
            "connectionBoost": (cats["connection"]["score"] or 0) / 100,
            "factors": notes, "chance": chance, "facts": donor_facts(d, s, c, as_of),
            "likelyGift": likely_shown,
            "likelyGiftBasis": None if likely is None else "one-time gifts" if s["askGifts"] else "all money gifts",
            # Expected value = chance x the likely gift shown on the card. None (blank, not $0) when either is unknown,
            # and for a failed card or a new donor, who are not asked for money.
            "expectedValue": js_round(likely_shown * chance["percent"] / 100) if asks and chance and likely_shown is not None else None,
            # nextStep stays call, email or card (the screen's icon); nextStepDetail says what to do and why.
            "reason": reason, "nextStep": step["action"] if step["action"] != "wait" else next_step_for(d),
            "nextStepDetail": step,
            "talkingPoints": outreach.talking_points(d, s, gifts_by.get(cid, []), contacts_by.get(cid, []), promise, as_of),
            # An open promise: promiseDue is True once its follow-up date has come and no gift has arrived.
            "promiseDue": bool(promise and promise["due"]),
            "promisedOn": promise["promisedOn"] if promise else None,
            "followUpOn": promise["followUpOn"] if promise else None,
            "checkStatus": check_status,
            "suggestedAsk": suggested_ask(s, situation), "yearsInARow": years_in_a_row(s, as_of),
            "lastGiftDate": s["lastCash"]["date"] if s["lastCash"] else None,
            "lastGiftAmount": s["lastCash"]["amount"] if s["lastCash"] else None,
            "lastContactDate": c["last"]["date"] if c and c["last"] else None,
            "lastContactType": c["last"]["contact_type"] if c and c["last"] else None,
            "quietUntil": c["quietUntil"] if c and c["quietUntil"] and c["quietUntil"] >= as_of else None,
            "isNewDonor": situation == "first_gift_this_season",
            "doNotAsk": False, "solicitUnknown": d["do_not_solicit"] is None,
        }

    def scored_row(d: dict, s: dict, c: dict | None, situation: str, with_reason: bool, fix_only: bool) -> dict:
        """A ranked row for a donor with a reason to contact (with_reason False: the caller sets the reason)."""
        cid = d["constituent_id"]
        lik_cats = tv.likelihood_categories(d, s, c, as_of)
        size_cats = tv.size_categories(d, s, capacity.get(cid), {key: place(key, d["kind"], cid) for key in raw})
        likelihood, size, priority = tv.combine(lik_cats, size_cats, weights)
        still_arriving = s["lastRecurringDate"] is not None and days_between(s["lastRecurringDate"], as_of) <= MONTHLY_STILL_ARRIVING_DAYS
        check_status = d["monthly_status"] in ("Card failed", "Ended by donor") and still_arriving
        notes = _capacity_notes(s, capacity.get(cid), d) + _connection_notes(d, s, c, as_of)
        reason = _reason(situation, d, s, as_of, check_status, notes) if with_reason else ""
        if fix_only and with_reason:
            reason += " Marked do not solicit: fix the card only, and do not ask for money."
        row = row_for(d, s, c, situation, {**lik_cats, **size_cats}, likelihood, size, priority, reason, check_status, notes)
        row["doNotAsk"] = fix_only
        return row

    for d in data.donors:
        cid = d["constituent_id"]
        s = stats.get(cid, NO_GIFTS)
        c = facts.get(cid)
        situation = tv.situation_of(d, s, as_of)
        dns = d["do_not_solicit"]
        # A failed monthly card is a fix, not an ask: listed even when marked do not solicit, unless every way of
        # reaching them is ruled out.
        fix_only = (dns is True and situation == "card_failed"
                    and not all(d.get(k) is True for k in ("do_not_call", "do_not_email", "do_not_mail")))
        if dns is True and not fix_only:
            left_out["doNotSolicit"] += 1  # do not solicit wins over everything, a promise included
            continue
        promise = promises.get(cid)
        if promise is not None and not promise["due"]:
            # They said they would give: off To contact until the follow-up date, on the "waiting" list instead.
            left_out["waitingOnPromise"] += 1
            waiting.append({"constituent_id": cid, "display_name": d["display_name"], "constituent_type": d["constituent_type"],
                            "promisedOn": promise["promisedOn"], "followUpOn": promise["followUpOn"], "source": promise["source"],
                            "text": outreach.promise_text(promise) + "."})
            if include_everyone:  # the board still shows their card in Contacted or Responded
                row = scored_row(d, s, c, situation or "promised", False, fix_only)
                row["reason"] = waiting[-1]["text"]
                waiting[-1]["nextStepDetail"] = row["nextStepDetail"]
                quiet_rows.append(row)
            else:
                waiting[-1]["nextStepDetail"] = outreach.next_step_detail(
                    d, contacts_by.get(cid, []), s["lastCash"]["date"] if s["lastCash"] else None, promise, as_of)
            continue
        if promise is not None:
            # The follow-up date has come and no gift: back at the top of To contact, quiet period or not.
            row = scored_row(d, s, c, situation or "promised", False, fix_only)
            row["reason"] = outreach.promise_text(promise) + "." + (
                " Marked do not solicit: fix the card only, and do not ask for money." if fix_only else "")
            row["doNotAsk"] = fix_only
            solicit_unknown += dns is None
            scored.append(row)
            continue
        quiet = bool(c and c["quietUntil"] and c["quietUntil"] >= as_of)
        if quiet:
            left_out["contactedRecently"] += 1
            if not include_everyone:
                continue
        if situation is None:
            if not quiet:
                left_out["noSituation"] += 1
                # They have already given this year. They are not on This week, but they are still possible donors:
                # after a rest period they go on their own list, for a second gift or a monthly gift.
                if (position(s, as_of)["gaveThis"] and s["lastCash"] is not None and dns is not True
                        and d["monthly_status"] != "Active" and days_between(s["lastCash"]["date"], as_of) >= rest_days):
                    lik_cats = tv.likelihood_categories(d, s, c, as_of)
                    size_cats = tv.size_categories(d, s, capacity.get(cid), {key: place(key, d["kind"], cid) for key in raw})
                    likelihood, size, priority = tv.combine(lik_cats, size_cats, weights)
                    notes = _capacity_notes(s, capacity.get(cid), d) + _connection_notes(d, s, c, as_of)
                    count_this = s["countByFy"].get(fy_now, 0)
                    reason = (f"Gave {dollars(s['cashByFy'].get(fy_now, 0))} this year"
                              + (f" in {count_this} gifts, the last" if count_this > 1 else "")
                              + f" on {short_date(s['lastCash']['date'])}. Could be asked for a second gift or a monthly gift.")
                    best = _best_connection(notes)
                    if best:
                        reason += f" {best}."
                    solicit_unknown += dns is None
                    gave_this_year.append(row_for(d, s, c, "gave_this_year", {**lik_cats, **size_cats}, likelihood, size,
                                                  priority, reason, False, notes))
            continue
        # Six months' rest after a gift before anyone is asked again. (A failed card is a fix and a first gift
        # is a welcome, not asks, so those still show; neither carries a suggested ask.)
        if (situation in ("lapsed_two_years", "lapsed_one_year", "lapsed_longer") and s["lastCash"] is not None
                and days_between(s["lastCash"]["date"], as_of) < rest_days):
            if not quiet:
                left_out["gaveRecently"] += 1
            continue

        row = scored_row(d, s, c, situation, True, fix_only)
        if quiet:
            quiet_rows.append(row)
        else:
            solicit_unknown += dns is None
            scored.append(row)

    order = _order_key(settings["orderBy"])
    scored.sort(key=order)
    gave_this_year.sort(key=order)
    ranked = lambda items: [{**item, "rank": i + 1} for i, item in enumerate(items)]  # noqa: E731

    donors = {d["constituent_id"]: d for d in data.donors}
    directors = [r for r in scored if _is_directors(donors[r["constituent_id"]])]
    rest = [r for r in scored if not _is_directors(donors[r["constituent_id"]])]

    picked: set[str] = set()

    def take(items: list[dict], count: int):
        for r in items:
            if count <= 0 or len(picked) >= settings["listSize"]:
                break
            if r["constituent_id"] not in picked:
                picked.add(r["constituent_id"])
                count -= 1

    take([r for r in rest if r["promiseDue"]], settings["listSize"])  # promises due first
    take([r for r in rest if r["isNewDonor"]], settings["newDonorSlots"])
    take([r for r in rest if r["kind"] == "organization"], settings["organizationSlots"])
    take([r for r in rest if r["kind"] == "person"], settings["listSize"])
    take(rest, settings["listSize"])

    zero = sum(1 for r in scored if r["priority"] == 0)
    if scored and zero * 2 > len(scored):
        warnings.append(f"With the current sliders, {zero:,} of the {len(scored):,} donors on the lists score 0, so they are "
                        "in order of yearly giving only. Move the sliders back toward the defaults.")
    if solicit_unknown:
        warnings.append(f"{solicit_unknown:,} listed donor(s) have a blank do-not-solicit cell. They are listed; check "
                        "their record before asking for money.")

    older_unthanked: list = []
    thank_first = build_thank_first(data, settings, older_unthanked)
    if older_unthanked:
        warnings.append(f"{len(older_unthanked):,} gift(s) older than {settings['thankWithinDays']} days are still marked not "
                        "thanked. They are left off Thank first; check them in Raiser's Edge.")
    result = {
        "asOf": as_of,
        "asOfIsToday": settings["asOfIsToday"],
        "orderBy": settings["orderBy"],
        "formula": "Priority = Likelihood x Size / 100",
        "weights": weights,
        "chanceStatus": chances.status(),
        "thankFirst": thank_first,
        # Unthanked gifts older than thankWithinDays: counted, not listed.
        "thankFirstOlderCount": len(older_unthanked),
        "thisWeek": ranked([r for r in rest if r["constituent_id"] in picked]),
        "forDirector": ranked(directors),
        # Donors who have given this year and have had a rest since: still possible donors, on their own list.
        "gaveThisYear": ranked(gave_this_year),
        "gaveThisYearCount": len(gave_this_year),
        "all": ranked(scored),
        "leftOut": left_out,
        # Donors who said they would give, left off To contact until their follow-up date. Soonest first.
        "waiting": sorted(waiting, key=lambda w: (w["followUpOn"], w["constituent_id"])),
        "warnings": warnings,
    }
    if include_everyone:
        result["everyone"] = ranked(sorted(scored + quiet_rows, key=order))
    return result


def tracking_counts(data: DonorData, as_of: str, contacts: list[dict] | None = None) -> list[dict]:
    """For each contact type: how many contacts were followed by a gift within 60 days. A count, not proof."""
    gift_dates: dict[str, list[str]] = defaultdict(list)
    for g in sorted_gifts(data.gifts):
        if is_money(g) and g["gift_date"] <= as_of:
            gift_dates[g["constituent_id"]].append(g["gift_date"])

    def gave(cid: str, after: str, until: str) -> bool:
        dates = gift_dates.get(cid, [])
        i = bisect.bisect_right(dates, after)
        return i < len(dates) and dates[i] <= until

    counts: dict[str, dict] = {}
    for c in data.contacts if contacts is None else contacts:
        if add_days(c["date"], FOLLOW_UP_DAYS) > as_of:
            continue
        name = c["contact_type"] or "Contact"
        row = counts.setdefault(name, {"contact_type": name, "contacts": 0, "followedByGift": 0, "sameDonorsYearEarlier": 0})
        row["contacts"] += 1
        row["followedByGift"] += gave(c["constituent_id"], c["date"], add_days(c["date"], FOLLOW_UP_DAYS))
        earlier = add_years(c["date"], -1)
        row["sameDonorsYearEarlier"] += gave(c["constituent_id"], earlier, add_days(earlier, FOLLOW_UP_DAYS))
    return sorted(counts.values(), key=lambda r: (-r["contacts"], r["contact_type"]))
