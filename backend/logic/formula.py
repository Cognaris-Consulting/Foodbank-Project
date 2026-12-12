"""The three lists from docs/plan.md, ranked by the two-value formula. Pure: data and settings in, lists out.

    Priority = Likelihood x Size / 100        (the scoring itself is in two_value.py)

This is a port of src/lib/logic (the TypeScript reference). test_backend.py checks that the
two give the same lists on the sample files.
"""

from __future__ import annotations

import bisect
import math
from collections import defaultdict
from datetime import date, timedelta

from data.files import DonorData

DEFAULT_SETTINGS = {
    "asOf": "2026-12-11",
    "risk": {"card_failed": 0.9, "lapsed_two_years": 0.7, "lapsed_one_year": 0.5, "first_gift_this_season": 0.4},
    "capacityBoostCap": 0.5,
    "connectionBoostCap": 0.5,
    "quietDays": 30,
    "thankMinAmount": 100,
    "thankAfterDays": 5,
    "listSize": 20,
    "topCount": 10,
    "organizationSlots": 3,
    "newDonorSlots": 2,
    "steps": ["To contact", "Contacted", "Responded", "Donated", "Thanked"],
    # After a gift, a donor is left alone for six months: not asked again, and not put back on a list.
    # A failed monthly card and a first gift are not asks (fix the card; welcome them), so they still show.
    "restDaysAfterGift": 183,
    # The two-value formula's category weights. Each is a slider.
    "weights": {"givingHabit": 40, "timing": 35, "connection": 25, "pastGiving": 60, "capacity": 40},
}

W = {
    "plannedGiftVehicle": 0.2,
    "homeValue": {"under_200k": 0, "200k_400k": 0, "400k_700k": 0.05, "700k_1m": 0.1, "1m_2m": 0.2, "2m_plus": 0.3},
    "yearsInHome": {"under_3": 0, "3_9": 0, "10_19": 0.03, "20_plus": 0.05},
    "otherProperties": 0.1,
    "largeLand": 0.1,
    "foundationAssets": {"under_1m": 0, "1m_10m": 0.1, "10m_100m": 0.2, "100m_plus": 0.3},
    "foundationGrants": {"under_50k": 0, "50k_250k": 0.05, "250k_1m": 0.1, "1m_plus": 0.2},
    "openPledge": 0.15,
    "warehouseTour": 0.15,
    "volunteerMany": 0.15,
    "volunteerSome": 0.08,
    "events": 0.1,
    "goodContact": 0.1,
    "foodDrive": 0.1,
    "yearsInARow": 0.1,
    "givingUp": 0.05,
    "usualMonthNow": 0.1,
}
MONTHLY_STILL_ARRIVING_DAYS = 45
REAL_CONTACT_TYPES = ("phone call", "meeting", "warehouse tour")
GOOD_OUTCOMES = ("good conversation", "interested in backpack program", "asked for a tour", "will give at year end", "updated card")
CAPACITY_METHODS = ("stock", "daf grant", "workplace giving")
MIN_SIMILAR = 20
FOLLOW_UP_DAYS = 60
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

# ----------------------------------------------------------------------- dates


def _d(iso: str) -> date:
    return date(int(iso[:4]), int(iso[5:7]), int(iso[8:10]))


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
    """Rounds halves up, like JavaScript's Math.round, so both engines agree."""
    return math.floor(x + 0.5)


def dollars(amount: float) -> str:
    return f"${amount:,.0f}" if abs(amount - round(amount)) < 0.005 else f"${amount:,.2f}"


# ---------------------------------------------------------------- gift stats


def _empty_stats() -> dict:
    return {"cashByFy": defaultdict(float), "countByFy": defaultdict(int), "cashGiftCount": 0, "firstCashDate": None,
            "lastCash": None, "usualMonth": None, "lastRecurringDate": None, "capacityMethods": [], "lastInKindDate": None,
            "firstCashAmount": None, "askGifts": [], "cashDates": [], "largestCash": 0.0, "lastSponsorOrDrive": None, "_months": [0] * 13}


NO_GIFTS = _empty_stats()


def gift_stats_by_donor(gifts: list[dict], as_of: str) -> dict[str, dict]:
    """One pass over the gifts on or before as_of, so the same code can look a year back."""
    stats: dict[str, dict] = {}
    for g in sorted((g for g in gifts if g["gift_date"] <= as_of), key=lambda g: (g["gift_date"], g["gift_id"])):
        s = stats.get(g["constituent_id"])
        if s is None:
            s = stats[g["constituent_id"]] = _empty_stats()
        if g["kind"] == "in_kind" or g["amount"] <= 0:
            if g["kind"] == "in_kind":
                s["lastInKindDate"] = g["gift_date"]
                s["lastSponsorOrDrive"] = g["gift_date"]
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
        s["largestCash"] = max(s["largestCash"], g["amount"])
        if g["kind"] == "sponsorship":
            s["lastSponsorOrDrive"] = g["gift_date"]
        if g["kind"] == "recurring":
            s["lastRecurringDate"] = g["gift_date"]
        else:
            s["_months"][month_of(g["gift_date"])] += 1
        if g["payment_method"].lower() in CAPACITY_METHODS and g["payment_method"] not in s["capacityMethods"]:
            s["capacityMethods"].append(g["payment_method"])
        if g["kind"] in ("one_time", "sponsorship", "grant"):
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
    average = sum(past) / len(past) if past else s["cashByFy"].get(fy, 0)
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


# ------------------------------------------------------------ chance of giving


def lapsed_key(s: dict, as_of: str) -> tuple[bool, bool, bool]:
    p = position(s, as_of)
    ahead = s["usualMonth"] is not None and fiscal_month_position(s["usualMonth"]) >= fiscal_month_position(month_of(as_of))
    return (ahead, s["countByFy"].get(p["fy"] - 1, 0) > 1, p["gaveBefore"])


class ChanceTable:
    """What similar donors did last year: who, in the same position on the same date, gave by June 30."""

    def __init__(self, gifts: list[dict], as_of: str):
        then = add_years(as_of, -1)
        fy_then = fiscal_year_of(then)
        window_end = min(f"{fy_then}-06-30", as_of)
        gave_after = {g["constituent_id"] for g in gifts
                      if g["amount"] > 0 and g["kind"] != "in_kind" and then < g["gift_date"] <= window_end}
        season_start = f"{fy_then - 1}-10-01"
        self.lapsed: list[tuple[tuple[bool, bool, bool], bool]] = []
        self.new_gave = self.new_total = 0
        for cid, s in gift_stats_by_donor(gifts, then).items():
            p = position(s, then)
            if p["gaveLast"] and not p["gaveThis"]:
                self.lapsed.append((lapsed_key(s, then), cid in gave_after))
            if s["firstCashDate"] is not None and s["firstCashDate"] >= season_start and s["cashGiftCount"] == 1:
                self.new_total += 1
                self.new_gave += cid in gave_after

    def _tally(self, match) -> tuple[int, int]:
        group = [gave for key, gave in self.lapsed if match(key)]
        return sum(group), len(group)

    def for_lapsed(self, s: dict, as_of: str) -> dict | None:
        ahead, several, before = lapsed_key(s, as_of)
        years = "gave the two years before" if before else "gave the year before only"
        count = "several gifts that year" if several else "one gift that year"
        timing = "usual giving month still ahead" if ahead else "usual giving month already past"
        steps = [
            (self._tally(lambda k: k == (ahead, several, before)), f"{years}, {count}, {timing}"),
            (self._tally(lambda k: k[0] == ahead and k[2] == before), f"{years}, {timing}"),
            (self._tally(lambda k: k[2] == before), years),
            (self._tally(lambda k: True), "gave the year before, nothing yet by this date"),
        ]
        for (gave, total), basis in steps:
            if total >= MIN_SIMILAR:
                return {"percent": js_round(100 * gave / total), "similarCount": total, "basis": basis}
        return None

    def for_new_donor(self) -> dict | None:
        if self.new_total < MIN_SIMILAR:
            return None
        return {"percent": js_round(100 * self.new_gave / self.new_total), "similarCount": self.new_total,
                "basis": "first gift in the same season last year; gave again by June"}


# ------------------------------------------------------------------- helpers


def next_step_for(d: dict) -> str:
    return "call" if d["has_phone"] is True else "email" if d["has_email"] is True else "card"


def contact_facts_by_donor(contacts: list[dict], as_of: str) -> dict[str, dict]:
    year_ago = add_years(as_of, -1)
    facts: dict[str, dict] = {}
    for c in sorted((c for c in contacts if c["date"] <= as_of), key=lambda c: c["date"]):
        f = facts.setdefault(c["constituent_id"], {"last": None, "lastReal": None, "tourInLastYear": False,
                                                    "goodContactInLastYear": False, "lastPledgeDate": None,
                                                    "strongOutcomeInLastYear": None,
                                                    "count": 0, "countLastYear": 0, "reached": 0, "tried": 0})
        kind = c["contact_type"].lower()
        f["last"] = c
        f["count"] += 1
        if c["date"] > year_ago:
            f["countLastYear"] += 1
        if kind in ("call", "phone call", "email", "letter", "mail", "card"):
            f["tried"] += 1
            if c["outcome"] and c["outcome"].lower() not in ("no answer", "left voicemail", "bounced", "no reply", ""):
                f["reached"] += 1
        if kind in REAL_CONTACT_TYPES:
            f["lastReal"] = c
        if c["date"] > year_ago:
            if kind == "warehouse tour":
                f["tourInLastYear"] = True
            if c["outcome"].lower() in GOOD_OUTCOMES:
                f["goodContactInLastYear"] = True
            if c["outcome"].lower() == "will give at year end":
                f["lastPledgeDate"] = c["date"]
                f["strongOutcomeInLastYear"] = "Said they will give at year end"
            elif c["outcome"].lower() == "asked for a tour" and f["strongOutcomeInLastYear"] is None:
                f["strongOutcomeInLastYear"] = "Asked for a tour"
    return facts


def donor_facts(d: dict, s: dict, c: dict | None, as_of: str) -> list[dict]:
    """Plain facts about one donor, worked out from the files already loaded (nothing new is collected).
    Each is {"label", "value"}; a fact with nothing to say is left out."""
    out: list[dict] = []

    def add(label: str, value) -> None:
        if value not in (None, "", 0):
            out.append({"label": label, "value": str(value)})

    fy = fiscal_year_of(as_of)
    count = s["cashGiftCount"]
    total = sum(s["cashByFy"].values())
    if s["firstCashDate"]:
        years = days_between(s["firstCashDate"], as_of) / 365.25
        add("Giving since", f"{short_date(s['firstCashDate'])} ({years:.1f} years)" if years >= 1 else short_date(s["firstCashDate"]))
    add("Gifts on record", f"{count} (since 2024)" if count else None)
    year_ago = add_years(as_of, -1)
    add("Gifts in the last 12 months", sum(1 for date in s["cashDates"] if date > year_ago))
    add("Given this fiscal year", dollars(s["cashByFy"].get(fy, 0)) if s["cashByFy"].get(fy, 0) else None)
    add("Given last fiscal year", dollars(s["cashByFy"].get(fy - 1, 0)) if s["cashByFy"].get(fy - 1, 0) else None)
    last, before = s["cashByFy"].get(fy - 1, 0), s["cashByFy"].get(fy - 2, 0)
    if last > 0 and before > 0:
        change = js_round((last - before) / before * 100)
        add("Last year against the year before", "about the same" if abs(change) < 5 else f"{'up' if change > 0 else 'down'} {abs(change)}%")
    add("Total on record", dollars(total) if total else None)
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
    add("Has given through", ", ".join(s["capacityMethods"]).lower().replace("daf grant", "a donor-advised fund") if s["capacityMethods"] else None)
    add("Last food drive or sponsorship", short_date(s["lastSponsorOrDrive"]) if s["lastSponsorOrDrive"] else None)
    add("Giving society", d.get("giving_society_fy26"))
    if c:
        add("Contacts on record", c["count"])
        add("Contacts in the last 12 months", c["countLastYear"])
        if c["tried"]:
            add("Reached when contacted", f"{c['reached']} of {c['tried']} calls, emails and letters")
        if c["last"]:
            outcome = f": {c['last']['outcome'].lower()}" if c["last"].get("outcome") else ""
            add("Last contact", f"{c['last']['contact_type']} on {short_date(c['last']['date'])} ({days_between(c['last']['date'], as_of)} days ago){outcome}")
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
    """A starting point for a conversation, from past one-time, sponsorship and grant gifts. Not a prediction."""
    # A failed card is fixed, and a brand-new donor is welcomed: neither is asked for an amount.
    if situation in ("card_failed", "first_gift_this_season"):
        return None
    gifts = sorted(s["askGifts"])
    if not gifts:
        return None
    mid = len(gifts) // 2
    typical = gifts[mid] if len(gifts) % 2 == 1 else (gifts[mid - 1] + gifts[mid]) / 2
    basis = (f"Based on one gift of {dollars(typical)}." if len(gifts) == 1
             else f"Usually gives {dollars(typical)}. Largest gift {dollars(gifts[-1])}.")
    return {"low": _round_ask(typical), "high": _round_ask(typical * 1.5), "basis": basis}


def _capacity_notes(s: dict, row: dict | None, d: dict) -> list[dict]:
    notes = []

    def add(label: str, boost: float, invented: bool):
        if boost > 0:
            notes.append({"group": "capacity", "label": label, "boost": boost, "invented": invented})

    if s["capacityMethods"]:
        methods = ", ".join(s["capacityMethods"]).lower().replace("daf grant", "a donor-advised fund")
        add(f"Has given through {methods}", W["plannedGiftVehicle"], False)
    if not row:
        return notes
    if row["match_confidence"] in ("high", "medium"):
        if row["home_value_band"]:
            add(f"Home value band {row['home_value_band'].replace('_', ' ')}", W["homeValue"][row["home_value_band"]], True)
        if row["years_in_home_band"]:
            add(f"In the home {row['years_in_home_band'].replace('_', ' ')} years", W["yearsInHome"][row["years_in_home_band"]], True)
        if row["property_count"] is not None and row["property_count"] >= 2:
            add(f"{row['property_count']} properties", W["otherProperties"], True)
        if row["large_land"] is True:
            add("Large land (10 acres or more)", W["largeLand"], True)
    if d["constituent_type"] == "Foundation":
        if row["foundation_assets_band"]:
            add(f"Foundation assets {row['foundation_assets_band'].replace('_', ' ')}", W["foundationAssets"][row["foundation_assets_band"]], True)
        if row["foundation_grants_band"]:
            add(f"Foundation grants paid {row['foundation_grants_band'].replace('_', ' ')}", W["foundationGrants"][row["foundation_grants_band"]], True)
    return notes


def _connection_notes(d: dict, s: dict, c: dict | None, as_of: str) -> list[dict]:
    notes = []

    def add(group: str, label: str, boost: float):
        notes.append({"group": group, "label": label, "boost": boost, "invented": False})

    hours = d["volunteer_hours_last_12_mo"] or 0
    hours_text = f"{hours:g}"
    pledge = c["lastPledgeDate"] if c else None
    if pledge and (s["lastCash"] is None or s["lastCash"]["date"] <= pledge):
        add("connection", f"Said on {short_date(pledge)} they will give at year end; no gift since", W["openPledge"])
    if c and c["tourInLastYear"]:
        add("connection", "Toured the warehouse in the last 12 months", W["warehouseTour"])
    if hours >= 12:
        add("connection", f"Volunteered {hours_text} hours in the last 12 months", W["volunteerMany"])
    elif hours > 0:
        add("connection", f"Volunteered {hours_text} hours in the last 12 months", W["volunteerSome"])
    events = len(d["events_attended"])
    if events:
        add("connection", f"Came to {events} event{'s' if events > 1 else ''}", W["events"])
    if c and c["goodContactInLastYear"]:
        add("connection", "A good contact in the last 12 months", W["goodContact"])
    if s["lastInKindDate"] is not None and s["lastInKindDate"] > add_years(as_of, -1):
        add("connection", "Ran a food drive in the last 12 months", W["foodDrive"])

    row = years_in_a_row(s, as_of)
    if row >= 3:
        add("momentum", f"Has given {row} fiscal years in a row", W["yearsInARow"])
    if trend(s, as_of) == "up":
        add("momentum", "Giving is up on the two years before", W["givingUp"])
    if s["usualMonth"] is not None:
        now = month_of(as_of)
        if s["usualMonth"] in (now, now % 12 + 1):
            add("momentum", f"Usually gives in {MONTHS[s['usualMonth'] - 1]}", W["usualMonthNow"])
    return notes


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
    best = sorted((n for n in notes if n["group"] == "connection"), key=lambda n: -n["boost"])
    if best:
        text += f" {best[0]['label']}."
    return text


def _is_directors(d: dict) -> bool:
    return d["constituent_type"] == "Foundation" or "director" in (d["assigned_to"] or "").lower()


# -------------------------------------------------------------------- lists


def build_thank_first(data: DonorData, settings: dict) -> list[dict]:
    as_of = settings["asOf"]
    donors = {d["constituent_id"]: d for d in data.donors}
    items = []
    for g in data.gifts:
        if g["acknowledged"] is not False or g["gift_date"] > as_of:
            continue
        donor = donors.get(g["constituent_id"])
        if donor is None:
            continue
        food_drive = g["kind"] == "in_kind"
        if not food_drive and g["amount"] < settings["thankMinAmount"]:
            continue
        waiting = days_between(g["gift_date"], as_of)
        if waiting < settings["thankAfterDays"]:
            continue
        if food_drive:
            what = "Food drive" + (f" of {g['in_kind_pounds']:,} lb" if g["in_kind_pounds"] is not None else "")
        else:
            what = dollars(g["amount"]) + (" monthly gift" if g["kind"] == "recurring" else " gift")
        thank_only = " Thank only: do not ask for money." if donor["do_not_solicit"] else ""
        items.append({
            "constituent_id": donor["constituent_id"], "display_name": donor["display_name"],
            "constituent_type": donor["constituent_type"], "gift_id": g["gift_id"], "gift_date": g["gift_date"],
            "amount": g["amount"], "in_kind_pounds": g["in_kind_pounds"], "daysWaiting": waiting,
            "reason": f"{what} on {short_date(g['gift_date'])}, not thanked after {waiting} days.{thank_only}",
            "nextStep": next_step_for(donor), "thankOnly": donor["do_not_solicit"],
            "phone": donor.get("phone"), "email": donor.get("email"),
        })
    return sorted(items, key=lambda t: (-t["daysWaiting"], t["constituent_id"]))


def _median(values: list[float]) -> float | None:
    if not values:
        return None
    v = sorted(values)
    mid = len(v) // 2
    return v[mid] if len(v) % 2 == 1 else (v[mid - 1] + v[mid]) / 2


def _clean_settings(settings: dict | None, default_weights: dict) -> tuple[dict, dict]:
    """Settings arrive from sliders and saved files. Anything unusable falls back to its default,
    so a bad value can never crash the ranking or quietly switch a category off."""
    merged = {**DEFAULT_SETTINGS, **(settings or {})}

    def whole(key: str, low: int, high: int) -> int:
        value = merged.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or value in (float("inf"), float("-inf")):
            return DEFAULT_SETTINGS[key]
        return max(low, min(high, int(value)))

    merged["listSize"] = whole("listSize", 1, 500)
    merged["quietDays"] = whole("quietDays", -1, 3650)
    merged["restDaysAfterGift"] = whole("restDaysAfterGift", 0, 3650)
    merged["thankAfterDays"] = whole("thankAfterDays", 0, 365)
    merged["organizationSlots"] = whole("organizationSlots", 0, 500)
    merged["newDonorSlots"] = whole("newDonorSlots", 0, 500)
    amount = merged.get("thankMinAmount")
    if isinstance(amount, bool) or not isinstance(amount, (int, float)) or amount != amount or amount < 0:
        merged["thankMinAmount"] = DEFAULT_SETTINGS["thankMinAmount"]
    as_of = merged.get("asOf")
    try:
        if not isinstance(as_of, str) or len(as_of) != 10 or _d(as_of).isoformat() != as_of:
            raise ValueError
    except (ValueError, TypeError):
        merged["asOf"] = DEFAULT_SETTINGS["asOf"]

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


def build_call_lists(data: DonorData, settings: dict | None = None) -> dict:
    from . import two_value as tv  # imported here because two_value uses the helpers above

    settings, weights = _clean_settings(settings, tv.DEFAULT_WEIGHTS)
    as_of = settings["asOf"]
    capacity = {row["constituent_id"]: row for row in data.capacity}
    quiet_from = add_days(as_of, -settings["quietDays"])

    def score_everyone(when: str) -> dict[str, dict]:
        """Likelihood and Size for every donor, using only what was known on `when`."""
        stats = gift_stats_by_donor(data.gifts, when)
        contacts = contact_facts_by_donor(data.contacts, when)
        raw: dict[str, dict[str, dict[str, float]]] = {k: {"person": {}, "organization": {}} for k in ("typical", "largest", "yearly")}
        for d in data.donors:
            s = stats.get(d["constituent_id"])
            if s is None or s["lastCash"] is None:
                continue
            typical = _median(s["askGifts"])
            if typical is not None:
                raw["typical"][d["kind"]][d["constituent_id"]] = typical
            raw["largest"][d["kind"]][d["constituent_id"]] = s["largestCash"]
            raw["yearly"][d["kind"]][d["constituent_id"]] = yearly_value(s, when, d["monthly_amount"], d["monthly_status"])
        # "Similar donors": people are compared with people, organizations with organizations.
        pct = {key: {kind: percentiles(values) for kind, values in by_kind.items()} for key, by_kind in raw.items()}
        # For telling the top tenth apart by dollars: where the top tenth starts, and the largest figure in the group.
        tail = {key: {kind: _top_tenth(values) for kind, values in by_kind.items()} for key, by_kind in raw.items()}

        def place(key: str, kind: str, cid: str):
            if cid not in pct[key][kind]:
                return None
            return (pct[key][kind][cid], raw[key][kind][cid], *tail[key][kind])
        scored = {}
        for d in data.donors:
            cid = d["constituent_id"]
            s = stats.get(cid, NO_GIFTS)
            c = contacts.get(cid)
            if when != as_of:
                # Looking a year back: the monthly status in the export is today's, not that day's, so leave it out.
                d = {**d, "monthly_status": None}
            likelihood_cats = tv.likelihood_categories(d, s, c, when)
            size_cats = tv.size_categories(d, s, capacity.get(cid), {key: place(key, d["kind"], cid) for key in raw})
            likelihood, size, priority = tv.combine(likelihood_cats, size_cats, weights)
            scored[cid] = {"stats": s, "contacts": c, "categories": {**likelihood_cats, **size_cats}, "likelihood": likelihood,
                           "size": size, "priority": priority, "situation": tv.situation_of(d, s, when),
                           "yearly": raw["yearly"][d["kind"]].get(cid, 0.0), "sizePct": pct["yearly"][d["kind"]].get(cid, 0)}
        return scored

    now = score_everyone(as_of)

    # Chance of giving: donors in the same Likelihood band on this date last year, and how many gave by June 30.
    then_date = add_years(as_of, -1)
    window_end = min(f"{fiscal_year_of(then_date)}-06-30", as_of)
    gave_after = {g["constituent_id"] for g in data.gifts
                  if g["amount"] > 0 and g["kind"] != "in_kind" and then_date < g["gift_date"] <= window_end}
    bands = [[0, 0] for _ in range(10)]
    # Donors who had already given by this date last year: how many gave again by June 30.
    again = {True: [0, 0], False: [0, 0]}  # keyed by "more than one gift so far that year"
    fy_then = fiscal_year_of(then_date)
    for cid, r in score_everyone(then_date).items():
        if r["stats"]["lastCash"] is not None and position(r["stats"], then_date)["gaveThis"]:
            several = r["stats"]["countByFy"].get(fy_then, 0) > 1
            again[several][1] += 1
            again[several][0] += cid in gave_after
        if r["situation"] is None or r["stats"]["lastCash"] is None:
            continue
        band = min(9, r["likelihood"] // 10)
        bands[band][1] += 1
        bands[band][0] += cid in gave_after

    # The plan: when the history is too short to score last year fairly, fall back to the simpler count
    # ("gave last fiscal year, nothing yet this year", split by timing and loyalty). Under three years of
    # gifts before the look-back date, last year's Likelihood could not earn "years in a row" or a trend.
    earliest = min((g["gift_date"] for g in data.gifts), default=as_of)
    short_history = days_between(earliest, then_date) < 3 * 365
    simple_chances = ChanceTable(data.gifts, as_of) if short_history else None

    def chance_for(likelihood: int) -> dict | None:
        band = min(9, likelihood // 10)
        for spread in range(10):  # widen the band until there are enough similar donors to count
            lo, hi = max(0, band - spread), min(9, band + spread)
            gave = sum(bands[i][0] for i in range(lo, hi + 1))
            total = sum(bands[i][1] for i in range(lo, hi + 1))
            if total >= MIN_SIMILAR:
                return {"percent": js_round(100 * gave / total), "similarCount": total,
                        "basis": f"donors with a Likelihood of {lo * 10} to {hi * 10 + 10} on this date last year"}
        return None

    def chance_again(several: bool) -> dict | None:
        gave, total = again[several]
        basis = "donors who had already given " + ("more than once" if several else "once") + " by this date last year, and gave again by June"
        if total < MIN_SIMILAR:
            gave, total = again[True][0] + again[False][0], again[True][1] + again[False][1]
            basis = "donors who had already given by this date last year, and gave again by June"
        return {"percent": js_round(100 * gave / total), "similarCount": total, "basis": basis} if total >= MIN_SIMILAR else None

    left_out = {"doNotSolicit": 0, "contactedRecently": 0, "gaveRecently": 0, "noSituation": 0}
    scored = []
    gave_this_year = []
    fy_now = fiscal_year_of(as_of)
    rest_days = settings.get("restDaysAfterGift", DEFAULT_SETTINGS["restDaysAfterGift"])
    for d in data.donors:
        cid = d["constituent_id"]
        r = now[cid]
        s, c, situation = r["stats"], r["contacts"], r["situation"]
        # Counted first, so the numbers shown are everyone marked do-not-solicit and everyone reached recently.
        if d["do_not_solicit"]:
            left_out["doNotSolicit"] += 1
            continue
        if c and c["lastReal"] and c["lastReal"]["date"] >= quiet_from:
            left_out["contactedRecently"] += 1
            continue
        if situation is None:
            left_out["noSituation"] += 1
            # They have already given this year. They are not on This week, but they are still possible donors:
            # after a rest period they go on their own list, for a second gift or a monthly gift.
            p_now = position(s, as_of)
            recently_contacted = bool(c and c["lastReal"] and c["lastReal"]["date"] >= quiet_from)
            if (p_now["gaveThis"] and s["lastCash"] is not None and not d["do_not_solicit"] and not recently_contacted
                    and d["monthly_status"] != "Active" and days_between(s["lastCash"]["date"], as_of) >= rest_days):
                notes = _capacity_notes(s, capacity.get(cid), d) + _connection_notes(d, s, c, as_of)
                count_this = s["countByFy"].get(fy_now, 0)
                reason = (f"Gave {dollars(s['cashByFy'].get(fy_now, 0))} this year"
                          + (f" in {count_this} gifts, the last" if count_this > 1 else "")
                          + f" on {short_date(s['lastCash']['date'])}. Could be asked for a second gift or a monthly gift.")
                best = sorted((n for n in notes if n["group"] == "connection"), key=lambda n: -n["boost"])
                if best:
                    reason += f" {best[0]['label']}."
                chance = chance_again(count_this > 1)
                likely_gift = _median(s["askGifts"])
                cats = r["categories"]
                gave_this_year.append({
                    "constituent_id": cid, "display_name": d["display_name"], "constituent_type": d["constituent_type"],
                    "phone": d.get("phone"), "email": d.get("email"),
                    "kind": d["kind"], "rank": 0, "priority": r["priority"], "likelihood": r["likelihood"], "size": r["size"],
                    "categories": cats, "yearlyValue": js_round(r["yearly"]), "sizeAmongSimilar": r["sizePct"],
                    "situation": "gave_this_year", "riskWeight": (cats["timing"]["score"] or 0) / 100,
                    "capacityBoost": (cats["capacity"]["score"] or 0) / 100, "connectionBoost": (cats["connection"]["score"] or 0) / 100,
                    "factors": notes, "chance": chance, "likelyGift": _round_ask(likely_gift) if likely_gift is not None else None,
                    "facts": donor_facts(d, s, c, as_of),
                    "expectedValue": js_round(likely_gift * chance["percent"] / 100) if chance and likely_gift is not None else 0,
                    "reason": reason, "nextStep": next_step_for(d), "checkStatus": False,
                    "suggestedAsk": suggested_ask(s, "gave_this_year"), "yearsInARow": years_in_a_row(s, as_of),
                    "lastGiftDate": s["lastCash"]["date"], "lastGiftAmount": s["lastCash"]["amount"],
                    "lastContactDate": c["last"]["date"] if c and c["last"] else None,
                    "lastContactType": c["last"]["contact_type"] if c and c["last"] else None, "isNewDonor": False,
                })
            continue
        # Six months' rest after a gift before anyone is asked again. (A failed card is a fix and a first gift
        # is a welcome, not asks, so those still show; neither carries a suggested ask.)
        if (situation in ("lapsed_two_years", "lapsed_one_year", "lapsed_longer") and s["lastCash"] is not None
                and days_between(s["lastCash"]["date"], as_of) < rest_days):
            left_out["gaveRecently"] += 1
            continue

        still_arriving = s["lastRecurringDate"] is not None and days_between(s["lastRecurringDate"], as_of) <= MONTHLY_STILL_ARRIVING_DAYS
        check_status = d["monthly_status"] in ("Card failed", "Ended by donor") and still_arriving
        notes = _capacity_notes(s, capacity.get(cid), d) + _connection_notes(d, s, c, as_of)
        chance = None
        if simple_chances is not None:
            p_now = position(s, as_of)
            if p_now["gaveLast"] and not p_now["gaveThis"]:
                chance = simple_chances.for_lapsed(s, as_of)
            elif situation == "first_gift_this_season":
                chance = simple_chances.for_new_donor()
        if chance is None:
            chance = chance_for(r["likelihood"])
        likely_gift = _median(s["askGifts"])
        cats = r["categories"]
        scored.append({
            "constituent_id": cid, "display_name": d["display_name"], "constituent_type": d["constituent_type"],
            "phone": d.get("phone"), "email": d.get("email"),
            "kind": d["kind"], "rank": 0,
            "priority": r["priority"], "likelihood": r["likelihood"], "size": r["size"], "categories": cats,
            "yearlyValue": js_round(r["yearly"]), "sizeAmongSimilar": r["sizePct"], "situation": situation,
            # Kept so earlier screens still work: the old formula's fields, filled from the new categories.
            "riskWeight": (cats["timing"]["score"] or 0) / 100,
            "capacityBoost": (cats["capacity"]["score"] or 0) / 100,
            "connectionBoost": (cats["connection"]["score"] or 0) / 100,
            "factors": notes, "chance": chance, "facts": donor_facts(d, s, c, as_of),
            "likelyGift": _round_ask(likely_gift) if likely_gift is not None else None,
            # Expected value = chance x the likely gift shown on the card (docs/plan.md). None for a new donor: no ask.
            "expectedValue": (js_round(_round_ask(likely_gift) * chance["percent"] / 100)
                              if chance and likely_gift is not None and situation != "first_gift_this_season" else 0),
            "reason": _reason(situation, d, s, as_of, check_status, notes), "nextStep": next_step_for(d),
            "checkStatus": check_status, "suggestedAsk": suggested_ask(s, situation),
            "yearsInARow": years_in_a_row(s, as_of),
            "lastGiftDate": s["lastCash"]["date"] if s["lastCash"] else None,
            "lastGiftAmount": s["lastCash"]["amount"] if s["lastCash"] else None,
            "lastContactDate": c["last"]["date"] if c and c["last"] else None,
            "lastContactType": c["last"]["contact_type"] if c and c["last"] else None,
            "isNewDonor": situation == "first_gift_this_season",
        })

    order = lambda r: (-r["priority"], -r["yearlyValue"], r["constituent_id"])  # noqa: E731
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

    take([r for r in rest if r["isNewDonor"]], settings["newDonorSlots"])
    take([r for r in rest if r["kind"] == "organization"], settings["organizationSlots"])
    take([r for r in rest if r["kind"] == "person"], settings["listSize"])
    take(rest, settings["listSize"])

    return {
        "asOf": as_of,
        "formula": "Priority = Likelihood x Size / 100",
        "weights": weights,
        "thankFirst": build_thank_first(data, settings),
        "thisWeek": ranked([r for r in rest if r["constituent_id"] in picked]),
        "forDirector": ranked(directors),
        # Donors who have given this year and have had a rest since: still possible donors, on their own list.
        "gaveThisYear": ranked(gave_this_year[: settings["listSize"]]),
        "gaveThisYearCount": len(gave_this_year),
        "all": ranked(scored),
        "leftOut": left_out,
    }


def tracking_counts(data: DonorData, as_of: str) -> list[dict]:
    """For each contact type: how many contacts were followed by a gift within 60 days. A count, not proof."""
    gift_dates: dict[str, list[str]] = defaultdict(list)
    for g in data.gifts:
        if g["amount"] > 0 and g["kind"] != "in_kind" and g["gift_date"] <= as_of:
            gift_dates[g["constituent_id"]].append(g["gift_date"])
    gave = lambda cid, after, until: any(after < dt <= until for dt in gift_dates.get(cid, []))  # noqa: E731
    counts: dict[str, dict] = {}
    for c in data.contacts:
        if add_days(c["date"], FOLLOW_UP_DAYS) > as_of:
            continue
        row = counts.setdefault(c["contact_type"], {"contact_type": c["contact_type"], "contacts": 0,
                                                    "followedByGift": 0, "sameDonorsYearEarlier": 0})
        row["contacts"] += 1
        row["followedByGift"] += gave(c["constituent_id"], c["date"], add_days(c["date"], FOLLOW_UP_DAYS))
        earlier = add_years(c["date"], -1)
        row["sameDonorsYearEarlier"] += gave(c["constituent_id"], earlier, add_days(earlier, FOLLOW_UP_DAYS))
    return sorted(counts.values(), key=lambda r: (-r["contacts"], r["contact_type"]))
