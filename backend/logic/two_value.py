"""The two-value formula from docs/plan.md: Likelihood (will they give?) and Size (how much?).

Each value is built from categories; every item in a category is scored 0 to 100.
A blank (None) means unknown: it is left out of the average and never counts as zero.

    category score = average of its items that have data
    Likelihood     = weighted average of Giving habit, Timing, Connection
    Size           = weighted average of Past giving, Capacity
    Priority       = Likelihood x Size / 100

Every weight is a setting. The numbers here are starting guesses.
"""

from __future__ import annotations

import math

from .formula import (
    MONTHLY_STILL_ARRIVING_DAYS,
    MONTHS,
    NEW_DONOR_DAYS,
    add_years,
    days_between,
    js_round,
    month_of,
    position,
    trend,
    years_in_a_row,
)

DEFAULT_WEIGHTS = {"givingHabit": 40, "timing": 35, "connection": 25, "pastGiving": 60, "capacity": 40}
CATEGORY_LABELS = {"givingHabit": "Giving habit", "timing": "Timing", "connection": "Connection",
                   "pastGiving": "Past giving in dollars", "capacity": "Capacity"}
HOME_VALUE = {"under_200k": 0, "200k_400k": 20, "400k_700k": 40, "700k_1m": 60, "1m_2m": 80, "2m_plus": 100}
YEARS_IN_HOME = {"under_3": 0, "3_9": 33, "10_19": 67, "20_plus": 100}
FOUNDATION_ASSETS = {"under_1m": 0, "1m_10m": 33, "10m_100m": 67, "100m_plus": 100}
FOUNDATION_GRANTS = {"under_50k": 0, "50k_250k": 33, "250k_1m": 67, "1m_plus": 100}


def _item(label: str, score: float | None, note: str = "", invented: bool = False) -> dict:
    return {"label": label, "score": None if score is None else js_round(score), "note": note, "invented": invented}


def _average(items: list[dict]) -> int | None:
    known = [i["score"] for i in items if i["score"] is not None]
    return js_round(sum(known) / len(known)) if known else None


def _weighted(categories: dict[str, dict], weights: dict, keys: list[str]) -> int:
    """Weighted average of the categories that have a score. A category with no data is left out, not counted as 0.
    A category that knows only part of what it could (see `coverage`) counts for that much less, so missing
    data can neither lift a donor nor sink them."""
    total = weight_sum = 0.0
    for key in keys:
        score = categories[key].get("knownSignsScore", categories[key]["score"])
        weight = float(weights.get(key, DEFAULT_WEIGHTS[key])) * categories[key].get("coverage", 1.0)
        if score is not None and weight > 0:
            total += score * weight
            weight_sum += weight
    return js_round(total / weight_sum) if weight_sum else 0


def months_until(usual_month: int, as_of: str) -> int:
    """0 = this month, 1 = next month ... 11 = it just passed."""
    return (usual_month - month_of(as_of)) % 12


def top_and_bottom_five(percentile: int) -> int:
    """Top 5% of similar donors = 100, bottom 5% = 0, even steps between."""
    return js_round(max(0.0, min(100.0, (percentile - 5) / 90 * 100)))


# Gift size is scored in dollars, not by place among other donors. Place flattens the top: everyone in the
# top few percent reads the same, whether they give $1,200 a year or $36,000. Dollars on a ratio scale do not:
# each doubling of the amount adds the same number of points. On the invented sample, checked against later gifts,
# dollars found more money than place at list lengths 50 and 100 on most dates tried, and the result was mixed at
# 10 and 20 (place did better from 2025-12-11). That is a check on invented data, not proof: re-check on a real export.
SIZE_FLOOR_DOLLARS = 25        # scores 0
SIZE_CEILING_DOLLARS = 50_000  # scores 100


def amount_score(amount: float | None) -> int:
    """A dollar figure on a 0 to 100 scale: $25 or less = 0, $50,000 or more = 100, and each doubling in
    between adds about 9 points ($100 = 18, $1,000 = 49, $10,000 = 79)."""
    if not amount or amount <= SIZE_FLOOR_DOLLARS:
        return 0
    share = math.log(amount / SIZE_FLOOR_DOLLARS) / math.log(SIZE_CEILING_DOLLARS / SIZE_FLOOR_DOLLARS)
    return js_round(100 * min(1.0, share))


def situation_of(d: dict, s: dict, as_of: str) -> str | None:
    """Why this donor is worth contacting now. None = no reason to contact, so they are not listed."""
    p = position(s, as_of)
    if d["monthly_status"] == "Card failed":
        return "card_failed"
    # A first gift in the last 90 days: the same test the Timing item uses. Checked before the lapsed test, so a
    # first gift in June is still welcomed in July instead of looking like "gave last year, nothing this year".
    if s["firstCashDate"] is not None and 0 <= days_between(s["firstCashDate"], as_of) <= NEW_DONOR_DAYS:
        return "first_gift_this_season"
    if p["gaveLast"] and not p["gaveThis"]:
        return "lapsed_two_years" if p["gaveBefore"] else "lapsed_one_year"
    # Gave once upon a time, and not in this fiscal year or the last: still a possible donor, so still on the list.
    if s["lastCash"] is not None and not p["gaveThis"]:
        return "lapsed_longer"
    return None


def likelihood_categories(d: dict, s: dict, c: dict | None, as_of: str) -> dict[str, dict]:
    p = position(s, as_of)
    has_gifts = s["lastCash"] is not None

    # ---- Giving habit
    habit = []
    if has_gifts:
        months_ago = days_between(s["lastCash"]["date"], as_of) / 30.44
        recency = 100 if months_ago <= 12 else 75 if months_ago <= 18 else 50 if months_ago <= 24 else 25 if months_ago <= 36 else 0
        habit.append(_item("How recently they gave", recency, f"Last gift {s['lastCash']['date']}"))
        year_ago = add_years(as_of, -1)
        in_last_year = sum(1 for dt in s["cashDates"] if dt > year_ago)
        monthly_now = s["lastRecurringDate"] is not None and days_between(s["lastRecurringDate"], as_of) <= MONTHLY_STILL_ARRIVING_DAYS
        if monthly_now or (in_last_year or 0) >= 4:
            often = 100
        elif s["cashGiftCount"] == 1:
            often = 20
        else:
            often = {3: 80, 2: 60, 1: 40}.get(in_last_year or 0, 30)
        habit.append(_item("How often", often, "Monthly donor" if monthly_now else f"{s['cashGiftCount']} gifts on record"))
        row = years_in_a_row(s, as_of)
        habit.append(_item("Years in a row", 100 if row >= 3 else 50 if row == 2 else 0, f"{row} fiscal year{'s' if row != 1 else ''} running"))
        direction = trend(s, as_of)
        if direction is not None:
            habit.append(_item("Giving up or down", {"up": 100, "flat": 50, "down": 0}[direction], f"Giving is {direction}"))

    # ---- Timing
    timing = []
    near = None
    if s["usualMonth"] is not None:
        ahead = months_until(s["usualMonth"], as_of)
        near = ahead <= 1
        timing.append(_item("Usual giving month is this month or next", 100 if near else max(0, 100 - 20 * (ahead - 1)) if ahead <= 5 else 0,
                            f"Usually gives in {MONTHS[s['usualMonth'] - 1]}"))
    if p["gaveThis"]:
        timing.append(_item("Gave last year, nothing yet this year", 0, "Already gave this fiscal year"))
    elif p["gaveLast"]:
        timing.append(_item("Gave last year, nothing yet this year", 100 if near else 60, "Nothing yet this fiscal year"))
    elif has_gifts:
        # Gave neither this fiscal year nor last: a known "no", so the usual month alone cannot make Timing 100.
        timing.append(_item("Gave last year, nothing yet this year", 0, "Nothing last fiscal year or this one"))
    if d["monthly_status"] == "Card failed":
        since = days_between(s["lastRecurringDate"], as_of) if s["lastRecurringDate"] else None
        if since is not None and since <= MONTHLY_STILL_ARRIVING_DAYS:
            timing.append(_item("Monthly card failed", 50, "Check status: a monthly gift arrived recently"))
        elif since is not None and since <= 120:
            timing.append(_item("Monthly card failed", 100, "Failed in about the last 90 days"))
        else:
            timing.append(_item("Monthly card failed", 50, "Failed some time ago"))
    if s["firstCashDate"] is not None and s["cashGiftCount"] >= 1 and 0 <= days_between(s["firstCashDate"], as_of) <= NEW_DONOR_DAYS:
        timing.append(_item("First gift this season", 100, f"First gift {s['firstCashDate']}"))

    # ---- Connection
    connection = []
    connection.append(_item("Warehouse tour", 100 if c and c["tourInLastYear"] else 0, "Toured in the last 12 months" if c and c["tourInLastYear"] else ""))
    hours = d["volunteer_hours_last_12_mo"]
    if hours is not None:
        connection.append(_item("Volunteering", max(0.0, min(100.0, hours / 12 * 100)), f"{hours:g} hours in the last 12 months"))
    events = len(d["events_attended"])
    connection.append(_item("Events attended", 100 if events >= 2 else 50 if events == 1 else 0, f"{events} event{'s' if events != 1 else ''}"))
    talk = 0
    talk_note = ""
    if c and c.get("strongOutcomeInLastYear"):
        talk, talk_note = 100, c["strongOutcomeInLastYear"]
    elif c and c["goodContactInLastYear"]:
        talk, talk_note = 60, "A good conversation in the last 12 months"
    connection.append(_item("A good recent conversation", talk, talk_note))
    recent_support = s["lastSponsorOrDrive"] is not None and s["lastSponsorOrDrive"] > add_years(as_of, -2)
    connection.append(_item("Sponsored, or ran a food drive", 100 if recent_support else 0, "In the last 2 years" if recent_support else ""))

    return {
        "givingHabit": {"label": CATEGORY_LABELS["givingHabit"], "score": _average(habit), "items": habit},
        "timing": {"label": CATEGORY_LABELS["timing"], "score": _average(timing), "items": timing},
        "connection": {"label": CATEGORY_LABELS["connection"], "score": _average(connection), "items": connection},
    }


def _place_words(pct: float) -> str:
    """Where a donor stands among similar donors, in words that are always true: never "more than 100%"."""
    if pct >= 100:
        return "Among the highest of similar donors"
    if pct <= 0:
        return "Among the lowest of similar donors"
    return f"More than {min(int(pct), 99)}% of similar donors"


def size_categories(d: dict, s: dict, row: dict | None, percentile_of: dict[str, int | None]) -> dict[str, dict]:
    """percentile_of: for typical, largest and yearly, this donor's place among similar donors: either the
    percentile (0-100) alone, or (percentile, amount, top-tenth mark, largest in the group), or None."""
    past = []
    for key, label in (("typical", "Typical gift"), ("largest", "Largest gift"), ("yearly", "Given in a usual year")):
        place = percentile_of.get(key)
        if place is None:
            continue
        pct, amount = (place[0], place[1]) if isinstance(place, tuple) else (place, None)
        if amount is None:  # no dollar figure passed: fall back to place among similar donors
            past.append(_item(label, top_and_bottom_five(pct), _place_words(pct)))
        else:
            past.append(_item(label, amount_score(amount), f"${amount:,.0f}. {_place_words(pct)}"))

    capacity = []
    # Giving by stock, a donor-advised fund or workplace giving is a sign of means. Paying by check or card says
    # nothing either way, so it is not counted as a zero (for people and organizations alike).
    if s["lastCash"] is not None and s["capacityMethods"]:
        capacity.append(_item("Gave by stock, donor-advised fund or workplace giving", 100, "Has given through " + ", ".join(s["capacityMethods"])))
    if row:
        if row["match_confidence"] in ("high", "medium"):
            if row["home_value_band"]:
                capacity.append(_item("Home value", HOME_VALUE[row["home_value_band"]], row["home_value_band"].replace("_", " "), True))
            if row["property_count"] is not None:
                capacity.append(_item("Other properties owned", 100 if row["property_count"] >= 3 else 50 if row["property_count"] == 2 else 0,
                                      f"{row['property_count']} in all", True))
            if row["large_land"] is not None:
                capacity.append(_item("Large land", 100 if row["large_land"] else 0, "10 acres or more" if row["large_land"] else "", True))
            if row["years_in_home_band"]:
                capacity.append(_item("Years in the home", YEARS_IN_HOME[row["years_in_home_band"]], row["years_in_home_band"].replace("_", " "), True))
        if d["constituent_type"] == "Foundation":
            bands = [v for v in (FOUNDATION_ASSETS.get(row["foundation_assets_band"] or ""), FOUNDATION_GRANTS.get(row["foundation_grants_band"] or "")) if v is not None]
            if bands:
                capacity.append(_item("Foundation assets and grants paid", sum(bands) / len(bands), "", True))

    # Capacity for a person has five possible signs (how they gave, home value, other properties, land, years in
    # the home). With only one of them known, one yes-or-no answer would otherwise swing 40% of Size to 0 or 100.
    # So the category counts in proportion to how much of it is known.
    known = sum(1 for i in capacity if i["score"] is not None)
    # An organization has two possible signs (how it gave; for a foundation, its assets and grants). Counting one
    # known sign as the whole picture let a single "no" take 40% of Size from a business that pays by check.
    possible = 5 if d["kind"] == "person" else max(known, 2)
    coverage = round(min(1.0, known / possible), 2)
    signs = _average(capacity)
    # What is shown: the signs that are known pull the bar away from the middle only as far as they cover.
    # One "yes" out of five possible signs reads 60, not 100. `knownSignsScore` keeps the plain average of
    # the known signs, which is what Size is worked out from (weighted by `coverage`).
    shown = signs if signs is None or coverage >= 1 else js_round(50 + (signs - 50) * coverage)
    label = CATEGORY_LABELS["capacity"] if coverage >= 1 or signs is None else f"{CATEGORY_LABELS['capacity']} ({known} of {possible} signs known)"
    return {
        "pastGiving": {"label": CATEGORY_LABELS["pastGiving"], "score": _average(past), "items": past},
        "capacity": {"label": label, "score": shown, "knownSignsScore": signs, "items": capacity, "coverage": coverage},
    }


def combine(likelihood_cats: dict, size_cats: dict, weights: dict) -> tuple[int, int, float]:
    likelihood = _weighted(likelihood_cats, weights, ["givingHabit", "timing", "connection"])
    size = _weighted(size_cats, weights, ["pastGiving", "capacity"])
    return likelihood, size, js_round(likelihood * size / 100 * 10) / 10


__all__ = ["DEFAULT_WEIGHTS", "likelihood_categories", "size_categories", "combine", "situation_of"]
