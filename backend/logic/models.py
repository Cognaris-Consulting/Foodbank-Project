"""Prediction model, learned from the gift history in the export that was loaded.

What it adds to the formula (it never changes the ranking of the list):
  1. Who is most likely to give in the next 60 days, as a rank among today's donors and a band
     (high = top tenth, medium = next 30%, low = the rest). A percentage is given only when the
     back-test showed the percentages land close to what really happened.
  2. A likely gift range for that window (low, likely, high), when there are enough gifts to learn it.
  3. A back-test on several past dates: the model is trained only on what was known before each date,
     then checked against what donors actually did, and compared with simple rules anyone could use.
     The report gives a plain-words verdict with the numbers behind it.
  4. Groundwork for learning from the team's contacts: contact history (export contact rows and the
     tool's own activity log) becomes inputs, and the report compares donors who were contacted with
     similar donors who were not, once there are enough of both.

Why rebuilding at every upload is right: each Raiser's Edge export holds the donors' full gift history,
so the newest export is always the best material to learn from. The model gets better as more history
and more logged contacts build up, not by remembering earlier uploads.

Nothing is learned from names, ZIP codes, or anything about a person other than their giving and contacts.
Nothing trained on the invented sample ships with the tool.

Everything about a donor at a date is computed only from gifts and contacts dated on or before that date,
so the model can never peek at the future (test_models.py checks this).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date

import numpy as np
import pandas as pd  # noqa: F401  (loaded here, once, so two requests can never load it at the same time)
import sklearn.ensemble  # noqa: F401
import sklearn.inspection  # noqa: F401
import sklearn.isotonic  # noqa: F401
import sklearn.metrics  # noqa: F401

from data.files import DonorData

# ---- Settings, in one place so they are easy to adjust once a real export arrives.
HORIZON_DAYS = 60            # "gave in the next 60 days"
CONTACT_WINDOW_DAYS = 30     # for the contact comparison: contacted within 30 days of the date
SNAPSHOT_STEP_DAYS = 30      # the model learns from the donor list as it stood every 30 days
MIN_HISTORY_DAYS = 180       # the first date it learns from is six months into the file
MIN_TRAINING_ROWS = 300
MIN_TRAINING_GIVERS = 30
MAX_TRAINING_ROWS = 60_000   # above this, a fixed random sample of rows is used, to keep large files fast
BACKTEST_DAYS = 365          # back-test dates are taken from the last 12 months
MIN_BACKTEST_DATES = 3
MIN_TEST_GIVERS = 100        # givers needed across the test dates before any claim of skill is made
SKILL_MARGIN = 0.02          # the model must beat the best simple rule by this much ranking score
CALIBRATION_DAYS = 90        # percentages are tuned on the most recent 90 days of finished outcomes
MIN_CALIBRATION_ROWS = 1000
MIN_CALIBRATION_GIVERS = 50
PERCENT_TOLERANCE = 0.25     # percentages are shown only if, on the test dates, they were within 25% of the truth
MIN_CONTACT_GROUP = 50       # donors needed in each group before the contacted / not contacted comparison is shown
HIGH_SHARE, MEDIUM_SHARE = 0.10, 0.40
SEED = 0

# Contact kinds that follow a gift rather than ask for one. They are not counted as outreach.
# Adjust when the real export's contact types are known.
ACKNOWLEDGEMENT_WORDS = ("thank", "acknowledg", "receipt")

GIFT_FEATURES = [
    "days_since_last_gift", "days_since_first_gift", "gift_count", "gifts_last_12_months", "dollars_last_12_months",
    "gifts_prior_12_months", "dollars_prior_12_months", "average_gift", "largest_gift", "last_gift",
    "monthly_gift_recently", "share_of_gifts_monthly", "gifts_same_weeks_last_year", "dollars_same_weeks_last_year",
    "gifts_same_weeks_two_years_ago", "typical_days_between_gifts", "season_sin", "season_cos", "is_organization",
]
CONTACT_FEATURES = ["days_since_last_contact", "contacts_last_90_days", "contacts_last_12_months", "reached_last_12_months"]
FEATURES = GIFT_FEATURES + CONTACT_FEATURES
FEATURE_LABELS = {
    "days_since_last_gift": "How recently they gave",
    "days_since_first_gift": "How long they have been a donor",
    "gift_count": "How many gifts they have made",
    "gifts_last_12_months": "Gifts in the last 12 months",
    "dollars_last_12_months": "Dollars in the last 12 months",
    "gifts_prior_12_months": "Gifts in the 12 months before that",
    "dollars_prior_12_months": "Dollars in the 12 months before that",
    "average_gift": "Their average gift",
    "largest_gift": "Their largest gift",
    "last_gift": "Their last gift",
    "monthly_gift_recently": "A monthly gift in the last 45 days",
    "share_of_gifts_monthly": "Share of their gifts that are monthly",
    "gifts_same_weeks_last_year": "Gave in these same weeks last year",
    "dollars_same_weeks_last_year": "Dollars in these same weeks last year",
    "gifts_same_weeks_two_years_ago": "Gave in these same weeks two years ago",
    "typical_days_between_gifts": "Usual gap between gifts",
    "season_sin": "Time of year",
    "season_cos": "Time of year",
    "is_organization": "Organization or person",
    "days_since_last_contact": "How recently the team contacted them",
    "contacts_last_90_days": "Contacts in the last 90 days",
    "contacts_last_12_months": "Contacts in the last 12 months",
    "reached_last_12_months": "Reached by the team in the last 12 months",
}
_COL = {name: i for i, name in enumerate(FEATURES)}
_STRIDE = 10_000_000  # bigger than any day number, so (donor, day) fits in one sortable integer


def _ordinal(iso: str) -> int:
    return date(int(iso[:4]), int(iso[5:7]), int(iso[8:10])).toordinal()


@dataclass
class _Events:
    """Dated events (gifts or contacts) for every donor, sorted by donor then day, with running totals.

    Any count or sum "for donor i between two days" is two binary searches and a subtraction, so a
    whole snapshot of every donor costs a handful of array operations, not a loop over donors.
    """
    key: np.ndarray                 # donor index * _STRIDE + day
    day: np.ndarray
    value: np.ndarray               # gift amount, or 1.0 for a contact
    running_max: np.ndarray         # largest value so far for that donor
    totals: dict[str, np.ndarray]   # running totals, each with a leading 0

    @classmethod
    def build(cls, donor: np.ndarray, day: np.ndarray, value: np.ndarray, flags: dict[str, np.ndarray]) -> "_Events":
        order = np.lexsort((value, day, donor))
        donor, day, value = donor[order], day[order], value[order]
        running_max = pd.Series(value).groupby(donor).cummax().to_numpy() if len(value) else value
        totals = {"value": np.concatenate([[0.0], np.cumsum(value)])}
        for name, flag in flags.items():
            totals[name] = np.concatenate([[0.0], np.cumsum(flag[order].astype(float))])
        return cls(donor.astype(np.int64) * _STRIDE + day, day, value, running_max, totals)

    def pos(self, donors: np.ndarray, t) -> np.ndarray:
        """Per donor: index just past their last event on or before day t."""
        return np.searchsorted(self.key, donors * _STRIDE + t, side="right")

    def window(self, donors: np.ndarray, lo, hi, total: str | None = None) -> np.ndarray:
        """Per donor: number of events (or the running total named) on days after lo, up to and including hi."""
        i, j = self.pos(donors, lo), self.pos(donors, hi)
        return (j - i).astype(float) if total is None else self.totals[total][j] - self.totals[total][i]


# Gift kinds that are not money received: a food drive or other goods, a promise, a cancelled promise, money given back.
NOT_MONEY_KINDS = ("in_kind", "pledge", "write_off", "refund")


def money_gifts(gifts: list[dict]) -> list[dict]:
    """Money received, with refunds netted: in-kind gifts, pledges, write-offs and zero amounts are left out, and
    each refund is taken off that donor's most recent gifts on or before the refund's date (a gift refunded in
    full disappears). A refund is never a gift event of its own."""
    money = sorted((g for g in gifts if g.get("kind") not in NOT_MONEY_KINDS and g.get("counts_as_money", True) is not False
                    and g["amount"] > 0), key=lambda g: (g["constituent_id"], g["gift_date"], g.get("gift_id", "")))
    refunds = [g for g in gifts if g.get("kind") == "refund" or g["amount"] < 0]
    if not refunds:
        return money
    amounts = [float(g["amount"]) for g in money]
    by_donor: dict[str, list[int]] = {}
    for i, g in enumerate(money):
        by_donor.setdefault(g["constituent_id"], []).append(i)
    for r in refunds:
        left = abs(float(r["amount"]))
        for i in reversed(by_donor.get(r["constituent_id"], [])):
            if left <= 0:
                break
            if money[i]["gift_date"] > r["gift_date"] or amounts[i] <= 0:
                continue
            taken = min(left, amounts[i])
            amounts[i] -= taken
            left -= taken
    return [{**g, "amount": a} if a != g["amount"] else g for g, a in zip(money, amounts) if a > 0.005]


def _gift_events(data: DonorData) -> tuple[list[str], _Events]:
    """Money gifts only (see money_gifts: refunds netted; in-kind, pledges and write-offs left out), indexed by
    donor in ID order."""
    rows = money_gifts(data.gifts)
    ids = sorted({g["constituent_id"] for g in rows})
    index = {cid: i for i, cid in enumerate(ids)}
    donor = np.array([index[g["constituent_id"]] for g in rows], dtype=np.int64)
    day = np.array([_ordinal(g["gift_date"]) for g in rows], dtype=np.int64)
    amount = np.array([float(g["amount"]) for g in rows], dtype=float)
    monthly = np.array([g["kind"] == "recurring" for g in rows], dtype=bool)
    return ids, _Events.build(donor, day, amount, {"monthly": monthly})


def _is_outreach(row: dict) -> bool:
    """A contact that asks or connects, not a thank-you that follows a gift. Unknown kinds count as outreach."""
    kind = str(row.get("kind") or row.get("contact_type") or "").lower()
    return not any(word in kind for word in ACKNOWLEDGEMENT_WORDS)


def _contact_events(contacts: list[dict], index: dict[str, int]) -> tuple[_Events, int]:
    """Outreach contacts for donors who have gifts, one per donor per day. Missing keys mean unknown."""
    by_day: dict[tuple[int, int], bool] = {}
    for row in contacts or []:
        i = index.get(str(row.get("constituent_id") or ""))
        if i is None or not _is_outreach(row):
            continue
        try:
            d = _ordinal(str(row.get("date") or "")[:10])
        except (ValueError, IndexError):
            continue
        by_day[(i, d)] = by_day.get((i, d), False) or row.get("reached") is True
    keys = sorted(by_day)
    donor = np.array([k[0] for k in keys], dtype=np.int64)
    day = np.array([k[1] for k in keys], dtype=np.int64)
    reached = np.array([by_day[k] for k in keys], dtype=bool)
    return _Events.build(donor, day, np.ones(len(keys)), {"reached": reached}), len(keys)


def _snapshot(gifts: _Events, contacts: _Events, is_org: np.ndarray, t: int):
    """Inputs for every donor with a gift on or before day t, from events on or before t only.

    Returns (donor indexes, input matrix). Outcomes are computed separately by _outcome.
    """
    everyone = np.arange(len(is_org), dtype=np.int64)
    first = np.searchsorted(gifts.key, everyone * _STRIDE, side="left")
    upto = gifts.pos(everyone, t)
    keep = upto > first
    donors, first, upto = everyone[keep], first[keep], upto[keep]
    n = (upto - first).astype(float)
    last_i = upto - 1
    first_day, last_day = gifts.day[first].astype(float), gifts.day[last_i].astype(float)
    total = gifts.totals["value"][upto] - gifts.totals["value"][first]
    monthly_total = gifts.totals["monthly"][upto] - gifts.totals["monthly"][first]
    angle = 2 * math.pi * date.fromordinal(t).timetuple().tm_yday / 365.25
    x = np.empty((len(donors), len(FEATURES)), dtype=float)
    x[:, _COL["days_since_last_gift"]] = t - last_day
    x[:, _COL["days_since_first_gift"]] = t - first_day
    x[:, _COL["gift_count"]] = n
    x[:, _COL["gifts_last_12_months"]] = gifts.window(donors, t - 365, t)
    x[:, _COL["dollars_last_12_months"]] = gifts.window(donors, t - 365, t, "value")
    x[:, _COL["gifts_prior_12_months"]] = gifts.window(donors, t - 730, t - 365)
    x[:, _COL["dollars_prior_12_months"]] = gifts.window(donors, t - 730, t - 365, "value")
    x[:, _COL["average_gift"]] = total / n
    x[:, _COL["largest_gift"]] = gifts.running_max[last_i]
    x[:, _COL["last_gift"]] = gifts.value[last_i]
    x[:, _COL["monthly_gift_recently"]] = (gifts.window(donors, t - 45, t, "monthly") > 0).astype(float)
    x[:, _COL["share_of_gifts_monthly"]] = monthly_total / n
    x[:, _COL["gifts_same_weeks_last_year"]] = gifts.window(donors, t - 365, t - 365 + HORIZON_DAYS)
    x[:, _COL["dollars_same_weeks_last_year"]] = gifts.window(donors, t - 365, t - 365 + HORIZON_DAYS, "value")
    x[:, _COL["gifts_same_weeks_two_years_ago"]] = gifts.window(donors, t - 730, t - 730 + HORIZON_DAYS)
    x[:, _COL["typical_days_between_gifts"]] = np.where(n > 1, (last_day - first_day) / np.maximum(n - 1, 1), t - first_day)
    x[:, _COL["season_sin"]] = math.sin(angle)
    x[:, _COL["season_cos"]] = math.cos(angle)
    x[:, _COL["is_organization"]] = is_org[donors]
    # Contacts on or before t. With no contact history these are all blank or zero, which the model ignores.
    c_first = np.searchsorted(contacts.key, donors * _STRIDE, side="left")
    c_upto = contacts.pos(donors, t)
    has = c_upto > c_first
    last_contact = contacts.day[np.where(has, c_upto - 1, 0)] if len(contacts.day) else np.zeros(len(donors))
    x[:, _COL["days_since_last_contact"]] = np.where(has, t - last_contact, np.nan)
    x[:, _COL["contacts_last_90_days"]] = contacts.window(donors, t - 90, t)
    x[:, _COL["contacts_last_12_months"]] = contacts.window(donors, t - 365, t)
    x[:, _COL["reached_last_12_months"]] = (contacts.window(donors, t - 365, t, "reached") > 0).astype(float)
    return donors, x


def _outcome(gifts: _Events, donors: np.ndarray, t: int) -> tuple[np.ndarray, np.ndarray]:
    """Whether each donor gave in the 60 days after t (not counting t itself), and how many dollars."""
    return (gifts.window(donors, t, t + HORIZON_DAYS) > 0).astype(int), gifts.window(donors, t, t + HORIZON_DAYS, "value")


def _fit_chance(x: np.ndarray, y: np.ndarray):
    """Plain gradient boosting. Its scores are used for ranking only; see _calibrate for percentages."""
    from sklearn.ensemble import HistGradientBoostingClassifier

    return HistGradientBoostingClassifier(max_depth=3, max_iter=150, learning_rate=0.06, l2_regularization=1.0,
                                          early_stopping=False, random_state=SEED).fit(x, y)


def _fit_amount(x: np.ndarray, dollars: np.ndarray):
    from sklearn.ensemble import HistGradientBoostingRegressor

    target = np.log1p(dollars)
    return {q: HistGradientBoostingRegressor(loss="quantile", quantile=q, max_depth=3, max_iter=150, learning_rate=0.06,
                                             early_stopping=False, random_state=SEED).fit(x, target)
            for q in (0.25, 0.5, 0.75)}


def _round_money(v: float) -> int:
    step = 5 if v < 100 else 25 if v < 1000 else 100 if v < 10000 else 500
    return int(max(step, round(v / step) * step))


def _auc(y: np.ndarray, score: np.ndarray) -> float | None:
    from sklearn.metrics import roc_auc_score

    return float(roc_auc_score(y, score)) if 0 < y.sum() < len(y) else None


def _top_share(n: int, share: float) -> int:
    return max(1, int(math.ceil(n * share)))


def _order(score: np.ndarray) -> np.ndarray:
    """Highest score first; ties keep donor ID order, so the same file always gives the same order."""
    return np.argsort(-score, kind="stable")


def _bands(score: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Rank (1 = most likely) and band for each donor, by rank among the donors scored together."""
    order = _order(score)
    rank = np.empty(len(score), dtype=int)
    rank[order] = np.arange(1, len(score) + 1)
    high, medium = _top_share(len(score), HIGH_SHARE), _top_share(len(score), MEDIUM_SHARE)
    band = np.where(rank <= high, "high", np.where(rank <= medium, "medium", "low"))
    return rank, band


def _simple_rules(x: np.ndarray) -> dict[str, np.ndarray]:
    """Rules anyone could use without a model, to compare against. Higher score = call first."""
    recency = -x[:, _COL["days_since_last_gift"]]
    return {
        # Gave in these same weeks last year; among those, the most recent donors first.
        "gave in these same weeks last year": x[:, _COL["gifts_same_weeks_last_year"]] * 1e6 + recency,
        "most recent gift first": recency,
    }


class _Rows:
    """Every donor at every learning date, stacked once, with outcomes."""

    def __init__(self, gifts: _Events, contacts: _Events, is_org: np.ndarray, snapshots: list[int]):
        parts = []
        for t in snapshots:
            donors, x = _snapshot(gifts, contacts, is_org, t)
            y, dollars = _outcome(gifts, donors, t)
            parts.append((np.full(len(donors), t), donors, x, y, dollars))
        self.t = np.concatenate([p[0] for p in parts]) if parts else np.array([], dtype=np.int64)
        self.donor = np.concatenate([p[1] for p in parts]) if parts else np.array([], dtype=np.int64)
        self.x = np.vstack([p[2] for p in parts]) if parts else np.empty((0, len(FEATURES)))
        self.y = np.concatenate([p[3] for p in parts]) if parts else np.array([], dtype=int)
        self.dollars = np.concatenate([p[4] for p in parts]) if parts else np.array([])
        # A fixed random number per row: "the rows with the smallest numbers" is a repeatable random sample.
        self.lottery = np.random.RandomState(SEED).random_sample(len(self.y))

    def pick(self, mask: np.ndarray, cap: int = MAX_TRAINING_ROWS) -> np.ndarray:
        idx = np.flatnonzero(mask)
        if len(idx) > cap:
            idx = np.sort(idx[np.argsort(self.lottery[idx], kind="stable")[:cap]])
        return idx


@dataclass
class _Fitted:
    model: object
    calibrator: object | None
    rows_used: int


def _time_split(rows: _Rows, stand_at: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Rows whose outcome had finished by `stand_at`, split in time order: earlier ones (to learn the ranking)
    and the most recent 90 days (to tune percentages). The earlier rows' outcomes all end before the recent
    rows begin, so the tuning is always checked on later dates than the learning."""
    finished = rows.t + HORIZON_DAYS <= stand_at
    if not finished.any():
        return finished, finished, finished
    latest = rows.t[finished].max()
    recent = finished & (rows.t > latest - CALIBRATION_DAYS)
    earlier = rows.t + HORIZON_DAYS <= rows.t[recent].min()
    return finished, earlier, recent


def _fit_procedure(rows: _Rows, stand_at: int) -> _Fitted | None:
    """Fits the model as it would have been fitted standing on day `stand_at`, using only outcomes finished by then.

    When there is enough data, the model is trained on the earlier dates and its scores are turned into
    percentages using the most recent 90 days of finished outcomes (calibration in time order). Otherwise
    it is trained on everything finished and gives a ranking only.
    """
    from sklearn.isotonic import IsotonicRegression

    finished, earlier, recent = _time_split(rows, stand_at)
    if not finished.any():
        return None
    cal_idx, early_idx = rows.pick(recent), rows.pick(earlier)
    y_cal, y_early = rows.y[cal_idx], rows.y[early_idx]
    if (len(cal_idx) >= MIN_CALIBRATION_ROWS and MIN_CALIBRATION_GIVERS <= y_cal.sum() < len(y_cal)
            and len(early_idx) >= MIN_TRAINING_ROWS and MIN_TRAINING_GIVERS <= y_early.sum() < len(y_early)):
        model = _fit_chance(rows.x[early_idx], y_early)
        calibrator = IsotonicRegression(out_of_bounds="clip", y_min=0.0, y_max=1.0)
        calibrator.fit(model.predict_proba(rows.x[cal_idx])[:, 1], y_cal)
        return _Fitted(model, calibrator, len(early_idx))
    idx = rows.pick(finished)
    y = rows.y[idx]
    if len(idx) < MIN_TRAINING_ROWS or y.sum() < MIN_TRAINING_GIVERS or y.sum() == len(y):
        return None
    return _Fitted(_fit_chance(rows.x[idx], y), None, len(idx))


def _group_test(y: np.ndarray, p: np.ndarray, rules: dict[str, np.ndarray]) -> dict:
    top = _order(p)[: _top_share(len(y), HIGH_SHARE)]
    out = {"donors": int(len(y)), "gave": int(y.sum()), "modelScore": _auc(y, p),
           "topTenthGave": int(y[top].sum()), "topTenthSize": int(len(top)), "rules": {}}
    for name, score in rules.items():
        rule_top = _order(score)[: len(top)]
        out["rules"][name] = {"score": _auc(y, score), "topTenthGave": int(y[rule_top].sum())}
    return out


def _back_test_date(rows: _Rows, gifts: _Events, contacts: _Events, is_org: np.ndarray, t: int) -> dict | None:
    fitted = _fit_procedure(rows, t)
    at = rows.t == t
    if fitted is None or not at.any():
        return None
    donors, x, y, dollars = rows.donor[at], rows.x[at], rows.y[at], rows.dollars[at]
    p = fitted.model.predict_proba(x)[:, 1]
    rules = _simple_rules(x)
    one_off = x[:, _COL["monthly_gift_recently"]] == 0
    _, band = _bands(p)
    entry = {
        "asOf": date.fromordinal(t).isoformat(),
        "all": _group_test(y, p, rules),
        "withoutMonthly": _group_test(y[one_off], p[one_off], {k: v[one_off] for k, v in rules.items()}),
        "predictedPct": round(100 * float(p.mean()), 1),
        "percentagePct": round(100 * float(fitted.calibrator.predict(p).mean()), 1) if fitted.calibrator else None,
        "actualPct": round(100 * float(y.mean()), 1),
        "bands": {b: {"donors": int((band == b).sum()), "gave": int(y[band == b].sum())} for b in ("high", "medium", "low")},
        # Kept for the contact comparison and the legacy summary; removed before the report is returned.
        "_detail": (fitted, donors, x, y, dollars, p),
    }
    # Contacted in the 30 days after the date (outreach only), for the contact comparison.
    entry["_contacted"] = contacts.window(donors, t, t + CONTACT_WINDOW_DAYS) > 0
    return entry


def _mean(values: list) -> float | None:
    values = [v for v in values if v is not None]
    return float(np.mean(values)) if values else None


def _summarise(tests: list[dict], group: str) -> dict:
    """Pools one group (all donors, or without monthly donors) across the test dates."""
    parts = [t[group] for t in tests]
    givers, donors = sum(p["gave"] for p in parts), sum(p["donors"] for p in parts)
    top_gave, top_size = sum(p["topTenthGave"] for p in parts), sum(p["topTenthSize"] for p in parts)
    model_score = _mean([p["modelScore"] for p in parts])
    rules = {}
    for name in parts[0]["rules"] if parts else []:
        rule_scores = [p["rules"][name]["score"] for p in parts]
        wins = sum(1 for p in parts if p["modelScore"] is not None and p["rules"][name]["score"] is not None
                   and p["modelScore"] > p["rules"][name]["score"])
        rules[name] = {"score": _round(_mean(rule_scores)), "datesModelWasBetter": wins,
                       "topTenthGavePct": _pct(sum(p["rules"][name]["topTenthGave"] for p in parts), top_size)}
    best = max(rules, key=lambda k: rules[k]["score"] or 0) if rules else None
    dated = sum(1 for p in parts if p["modelScore"] is not None)
    better = (best is not None and model_score is not None and rules[best]["score"] is not None
              and givers >= MIN_TEST_GIVERS
              and model_score - rules[best]["score"] >= SKILL_MARGIN
              and rules[best]["datesModelWasBetter"] * 2 > dated)
    return {"donorsTested": donors, "gave": givers, "baseRatePct": _pct(givers, donors),
            "modelScore": _round(model_score), "modelTopTenthGavePct": _pct(top_gave, top_size),
            "simpleRules": rules, "strongestSimpleRule": best, "betterThanStrongestRule": bool(better),
            "enoughGiversToJudge": givers >= MIN_TEST_GIVERS}


def _round(v: float | None) -> float | None:
    return None if v is None else round(v, 2)


def _pct(a: float, b: float) -> float | None:
    return round(100 * a / b, 1) if b else None


def _verdict(tests: list[dict]) -> tuple[str, str, dict]:
    n = len(tests)
    if n < MIN_BACKTEST_DATES:
        return ("not enough history to test",
                f"The prediction could be tested on {n} past date{'s' if n != 1 else ''}; at least {MIN_BACKTEST_DATES} are needed, "
                "each with a full 60 days of results and a year of history before it.", {})
    everyone, one_off = _summarise(tests, "all"), _summarise(tests, "withoutMonthly")
    if not everyone["enoughGiversToJudge"]:
        return ("not enough history to test",
                f"Only {everyone['gave']} gifts fell inside the test windows; at least {MIN_TEST_GIVERS} are needed to judge.",
                {"allDonors": everyone, "withoutMonthlyDonors": one_off})
    # Donors who are not monthly are the hard part: being better for them counts as being better.
    if one_off["betterThanStrongestRule"]:
        verdict = f"tested on {n} dates: better than a simple rule"
    elif everyone["betterThanStrongestRule"]:
        verdict = f"tested on {n} dates: better than a simple rule for monthly donors only"
    else:
        verdict = f"tested on {n} dates: no better than a simple rule"

    def line(s: dict, who: str) -> str:
        rule = s["strongestSimpleRule"]
        r = s["simpleRules"].get(rule, {})
        return (f"{who}: ranking score {s['modelScore']} against {r.get('score')} for the best simple rule (\"{rule}\"), "
                f"where 0.5 is a coin toss and 1 is perfect; the model was ahead on {r.get('datesModelWasBetter')} of {n} dates. "
                f"Of the model's top tenth, {s['modelTopTenthGavePct']}% gave within 60 days, against {r.get('topTenthGavePct')}% "
                f"for the rule and {s['baseRatePct']}% of all {s['donorsTested']} donor checks.")
    detail = line(everyone, "All donors") + " " + line(one_off, "Leaving out monthly donors")
    if not one_off["enoughGiversToJudge"]:
        detail += f" Only {one_off['gave']} non-monthly donors gave in the test windows, too few to judge that group."
    return verdict, detail, {"allDonors": everyone, "withoutMonthlyDonors": one_off}


def _contact_comparison(tests: list[dict], contacts_logged: int) -> dict:
    """Among donors with similar predicted chance, did those contacted give more often? A comparison, not proof."""
    contacted_n = not_n = 0
    contacted_gave = 0.0
    expected_gave = 0.0
    for t in tests:
        _, _, _, y, _, p = t["_detail"]
        c = t["_contacted"]
        # Ten groups of similar predicted chance, cut at this date's deciles.
        cuts = np.quantile(p, np.linspace(0, 1, 11)[1:-1])
        group = np.searchsorted(cuts, p, side="right")
        for g in np.unique(group):
            in_g = group == g
            yes, no = in_g & c, in_g & ~c
            if yes.sum() == 0 or no.sum() == 0:
                continue
            contacted_n += int(yes.sum())
            not_n += int(no.sum())
            contacted_gave += float(y[yes].sum())
            # What the contacted donors' rate would be if they gave like similar donors who were not contacted.
            expected_gave += float(yes.sum()) * float(y[no].mean())
    base = {"title": "Contacted against not contacted (a comparison, not proof)", "contactsLogged": contacts_logged,
            "contactedDonors": contacted_n, "notContactedDonors": not_n}
    if contacted_n >= MIN_CONTACT_GROUP and not_n >= MIN_CONTACT_GROUP:
        x_pct, y_pct = round(100 * contacted_gave / contacted_n), round(100 * expected_gave / contacted_n)
        word = "more" if x_pct > y_pct else "less" if x_pct < y_pct else "as"
        text = (f"donors who were contacted gave {word} often {'as' if word == 'as' else 'than'} similar donors who were not: "
                f"{x_pct}% against {y_pct}% ({contacted_n} and {not_n} donors, counted once per test date). "
                "This is a comparison, not proof the contact caused the gift.")
        return {**base, "available": True, "contactedGavePct": x_pct, "similarNotContactedGavePct": y_pct, "text": text}
    short = max(0, MIN_CONTACT_GROUP - min(contacted_n, not_n))
    text = (f"Not enough logged contacts yet to compare contacted donors with similar donors who were not. "
            f"About {short} more contacted donors are needed on the test dates (each contact counts once 60 days have "
            f"passed to see whether the donor gave). Logging every call on the board is what makes this possible.")
    return {**base, "available": False, "contactsNeeded": short, "text": text}


def build_model(data: DonorData, as_of: str, contacts: list[dict] | None = None) -> dict:
    """Trains on the loaded history and returns per-donor predictions plus a plain-words report.

    contacts: contact history as a list of dicts with constituent_id, date (YYYY-MM-DD) and, where known,
    kind (for example "call"; thank-you kinds are not counted as outreach) and reached (True/False).
    Pass the export's contact rows plus the tool's activity log. None means the export's contact rows only;
    an empty list means no contact history.
    """
    ids, gifts = _gift_events(data)
    if not ids:
        return {"byDonor": {}, "report": {"available": False, "why": "There are no dollar gifts in the files."}}
    index = {cid: i for i, cid in enumerate(ids)}
    contact_events, contacts_logged = _contact_events(data.contacts if contacts is None else contacts, index)
    kinds = {d["constituent_id"]: d["kind"] for d in data.donors}
    is_org = np.array([kinds.get(cid) == "organization" for cid in ids], dtype=float)

    t_now = _ordinal(as_of)
    first_day, last_data_day = int(gifts.day.min()), int(gifts.day.max())
    # The last date whose 60-day window is fully inside the data.
    last_labelled = min(t_now, last_data_day) - HORIZON_DAYS
    snapshots = list(range(first_day + MIN_HISTORY_DAYS, last_labelled + 1, SNAPSHOT_STEP_DAYS))
    rows = _Rows(gifts, contact_events, is_org, snapshots)
    not_enough = {"byDonor": {}, "report": {"available": False,
                                            "why": "There is not enough gift history in these files to learn from (about two years is needed)."}}
    if len(rows.y) < MIN_TRAINING_ROWS or rows.y.sum() < MIN_TRAINING_GIVERS or rows.y.sum() == len(rows.y):
        return not_enough

    # ---- Back-test on each learning date in the last 12 months, standing on that date and knowing only what was known then.
    tests = []
    for t in snapshots:
        if t >= t_now - BACKTEST_DAYS and t - first_day >= 365:
            entry = _back_test_date(rows, gifts, contact_events, is_org, t)
            if entry is not None:
                tests.append(entry)
    verdict, detail, summary = _verdict(tests)

    # Predicted against actual, by band and by date. "percentagePct" is what the tuned percentage said.
    by_band = {b: {"donors": sum(t["bands"][b]["donors"] for t in tests), "gave": sum(t["bands"][b]["gave"] for t in tests)}
               for b in ("high", "medium", "low")}
    for v in by_band.values():
        v["gavePct"] = _pct(v["gave"], v["donors"])
    by_date = [{k: t[k] for k in ("asOf", "predictedPct", "percentagePct", "actualPct")} for t in tests]
    misses = [abs(t["percentagePct"] - t["actualPct"]) / t["actualPct"] for t in tests
              if t["percentagePct"] is not None and t["actualPct"] > 0]
    percent_ok = (len(misses) >= MIN_BACKTEST_DATES and len(misses) == len(tests)
                  and float(np.median(misses)) <= PERCENT_TOLERANCE and max(misses) <= 2 * PERCENT_TOLERANCE)

    report: dict = {
        "available": True,
        "horizonDays": HORIZON_DAYS,
        "learnedFrom": (f"the full gift history in the loaded export, rebuilt each time a newer export is loaded"
                        f"{f', plus {contacts_logged} logged contacts' if contacts_logged else ''}"),
        "trainingExamples": int(len(rows.y)),
        "trainingDonors": int(len(np.unique(rows.donor))),
        "usesContacts": contacts_logged > 0,
        "contactsLogged": contacts_logged,
        "verdict": verdict,
        "verdictDetail": detail,
        "testedDates": len(tests),
        "backTestSummary": summary,
        "backTests": [{k: v for k, v in t.items() if not k.startswith("_")} for t in tests],
        "predictedVersusActual": {"byBand": by_band, "byDate": by_date},
        "percentShown": bool(percent_ok),
        "percentWhy": ("On the test dates the percentage was within 25% of what really happened, so it is shown."
                       if percent_ok else
                       "The percentage is not shown: on the test dates it was too far from what really happened, or it "
                       "could not be tested enough. Use the band (high, medium, low) instead."),
        "contactComparison": _contact_comparison(tests, contacts_logged),
        "whatMatteredMost": [],
        "backTest": None,
        "backTestWhy": verdict,
    }

    if tests:
        latest = tests[-1]
        fitted, _, x_test, y_test, dollars_test, p_test = latest["_detail"]
        # Drivers on the most recent test date, from a repeatable sample of at most 5,000 donors.
        try:
            from sklearn.inspection import permutation_importance

            keep = np.sort(np.argsort(np.random.RandomState(SEED).random_sample(len(y_test)), kind="stable")[:5000])
            importance = permutation_importance(fitted.model, x_test[keep], y_test[keep], scoring="roc_auc",
                                                n_repeats=3, random_state=SEED)
            seen, drivers = set(), []
            for i in np.argsort(-importance.importances_mean, kind="stable"):
                label = FEATURE_LABELS[FEATURES[i]]
                if importance.importances_mean[i] > 0.002 and label not in seen:
                    seen.add(label)
                    drivers.append(label)
            report["whatMatteredMost"] = drivers[:5]
        except Exception:
            pass
        report["backTest"] = _legacy_back_test(rows, latest, x_test, y_test, dollars_test, p_test)
        if report["backTest"] is not None:
            report["backTest"]["whatMatteredMost"] = report["whatMatteredMost"]

    # ---- Final model: as it would be fitted standing today, then score today's donors.
    fitted = _fit_procedure(rows, t_now)
    if fitted is None:
        return not_enough
    gave_rows = rows.pick(rows.y == 1)
    amount_models = _fit_amount(rows.x[gave_rows], rows.dollars[gave_rows]) if len(gave_rows) >= 100 else None
    donors_now, x_now = _snapshot(gifts, contact_events, is_org, t_now)
    by_donor = {}
    if len(donors_now):
        p_now = fitted.model.predict_proba(x_now)[:, 1]
        rank, band = _bands(p_now)
        percent = fitted.calibrator.predict(p_now) if (fitted.calibrator is not None and percent_ok) else None
        ranges = None
        if amount_models is not None:
            ranges = [np.expm1(amount_models[q].predict(x_now)) for q in (0.25, 0.5, 0.75)]
        for i, d in enumerate(donors_now):
            entry: dict = {
                "band": str(band[i]),
                "rank": int(rank[i]),
                "rankOf": int(len(donors_now)),
                # Kept because the screen reads it today. A number only when the back-test supports it; otherwise None.
                "chance60Pct": int(round(100 * float(percent[i]))) if percent is not None else None,
            }
            if ranges is not None:
                low, likely, high = sorted(max(1.0, float(r[i])) for r in ranges)
                entry.update({"giftLow": _round_money(low), "giftLikely": _round_money(likely), "giftHigh": _round_money(high)})
            by_donor[ids[d]] = entry
    report["scoredDonors"] = len(by_donor)
    report["bandsExplained"] = ("high = the top tenth of today's donors by the model's ranking, medium = the next 30%, "
                                "low = the rest. A band is a rank, not a promise.")
    return {"byDonor": by_donor, "report": report}


def _legacy_back_test(rows: _Rows, latest: dict, x: np.ndarray, y: np.ndarray, dollars: np.ndarray, p: np.ndarray) -> dict | None:
    """The older one-date summary, in the shape the screen reads today. Use `verdict` instead; this will go."""
    if not len(y):
        return None
    order = _order(p)
    top20, top_tenth = order[:20], order[: _top_share(len(y), HIGH_SHARE)]
    recency = _order(-x[:, _COL["days_since_last_gift"]])
    one_off = x[:, _COL["monthly_gift_recently"]] == 0
    out = {
        "asOf": latest["asOf"],
        "donors": int(len(y)),
        "gaveWithin60Days": int(y.sum()),
        "shareWhoGavePct": int(round(100 * y.mean())),
        "top20WhoGave": int(y[top20].sum()),
        "top20ByMostRecentGiftWhoGave": int(y[recency[:20]].sum()),
        "topTenthShareOfDollarsPct": int(round(100 * dollars[top_tenth].sum() / dollars.sum())) if dollars.sum() > 0 else None,
        "rankingScore": _round(_auc(y, p)),
    }
    if one_off.sum() >= 50:
        o = [i for i in order if one_off[i]][:20]
        out["withoutMonthlyDonors"] = {"donors": int(one_off.sum()), "shareWhoGavePct": int(round(100 * y[one_off].mean())),
                                       "top20WhoGave": int(y[o].sum())}
    # How often the actual gift fell in the predicted range, on this date, learning only from earlier gifts.
    t = _ordinal(latest["asOf"])
    train = rows.pick((rows.t + HORIZON_DAYS <= t) & (rows.y == 1))
    gave = y == 1
    if len(train) >= 100 and gave.sum() >= 20:
        models = _fit_amount(rows.x[train], rows.dollars[train])
        low, high = (np.expm1(models[q].predict(x[gave])) for q in (0.25, 0.75))
        actual = dollars[gave]
        out["giftRangeHitPct"] = int(round(100 * float(((actual >= low) & (actual <= high)).mean())))
    return out
