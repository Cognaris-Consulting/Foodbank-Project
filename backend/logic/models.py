"""Prediction models, learned from the gift history in the files that were loaded.

What this adds to the formula:
  1. Chance of a gift in the next 60 days, per donor (gradient boosting, calibrated).
  2. A likely gift range for that window (quantile regression: low, likely, high).
  3. "Still active" probability from a donor-lifetime model (BG/NBD), when it fits.
  4. A back-test: the model is trained only on what was known before the same date
     last year, then scored against what donors actually did. The report says how well it did.

Nothing is trained on names, ZIP codes, or anything about a person other than their giving.
The model is rebuilt from whatever export is loaded, so it adapts to real data; nothing
trained on the invented sample ships with the tool.
"""

from __future__ import annotations

import math
import warnings
from collections import defaultdict
from datetime import date

import numpy as np
import pandas as pd  # noqa: F401  (loaded here, once, so two requests can never load it at the same time)
import sklearn.calibration  # noqa: F401
import sklearn.ensemble  # noqa: F401
import sklearn.inspection  # noqa: F401
import sklearn.metrics  # noqa: F401

from data.files import DonorData

HORIZON_DAYS = 60
SNAPSHOT_STEP_DAYS = 30
MIN_HISTORY_DAYS = 180
MIN_TRAINING_ROWS = 300

FEATURES = [
    "days_since_last_gift", "days_since_first_gift", "gift_count", "gifts_last_12_months", "dollars_last_12_months",
    "gifts_prior_12_months", "dollars_prior_12_months", "average_gift", "largest_gift", "last_gift",
    "monthly_gift_recently", "share_of_gifts_monthly", "gifts_same_weeks_last_year", "dollars_same_weeks_last_year",
    "gifts_same_weeks_two_years_ago", "typical_days_between_gifts", "season_sin", "season_cos", "is_organization",
]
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
}


def _ordinal(iso: str) -> int:
    return date(int(iso[:4]), int(iso[5:7]), int(iso[8:10])).toordinal()


def _history(data: DonorData) -> dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """Per donor: sorted gift days, amounts, and whether each was a monthly gift. Dollar gifts only."""
    rows: dict[str, list[tuple[int, float, bool]]] = defaultdict(list)
    for g in data.gifts:
        if g["amount"] > 0 and g["kind"] != "in_kind":
            rows[g["constituent_id"]].append((_ordinal(g["gift_date"]), g["amount"], g["kind"] == "recurring"))
    out = {}
    for cid, items in rows.items():
        items.sort()
        out[cid] = (np.array([i[0] for i in items]), np.array([i[1] for i in items]), np.array([i[2] for i in items]))
    return out


def _features(days: np.ndarray, amounts: np.ndarray, monthly: np.ndarray, t: int, is_org: bool) -> list[float] | None:
    n = int(np.searchsorted(days, t, side="right"))
    if n == 0:
        return None
    d, a, m = days[:n], amounts[:n], monthly[:n]

    def window(lo: int, hi: int) -> tuple[int, float]:
        i, j = np.searchsorted(d, lo, side="right"), np.searchsorted(d, hi, side="right")
        return int(j - i), float(a[i:j].sum())

    n12, d12 = window(t - 365, t)
    np12, dp12 = window(t - 730, t - 365)
    same_n, same_d = window(t - 365, t - 365 + HORIZON_DAYS)
    same2_n, _ = window(t - 730, t - 730 + HORIZON_DAYS)
    recent_monthly = bool(m[d > t - 45].any())
    gaps = np.diff(d)
    day_of_year = date.fromordinal(t).timetuple().tm_yday
    angle = 2 * math.pi * day_of_year / 365.25
    return [
        float(t - d[-1]), float(t - d[0]), float(n), float(n12), d12, float(np12), dp12, float(a.mean()), float(a.max()),
        float(a[-1]), float(recent_monthly), float(m.mean()), float(same_n), same_d, float(same2_n),
        float(np.median(gaps)) if len(gaps) else float(t - d[0]), math.sin(angle), math.cos(angle), float(is_org),
    ]


def _label(days: np.ndarray, amounts: np.ndarray, t: int) -> tuple[int, float]:
    i, j = np.searchsorted(days, t, side="right"), np.searchsorted(days, t + HORIZON_DAYS, side="right")
    return int(j > i), float(amounts[i:j].sum())


def _snapshot(history: dict, kinds: dict[str, str], t: int, with_labels: bool):
    ids, x, y, dollars = [], [], [], []
    for cid, (days, amounts, monthly) in history.items():
        f = _features(days, amounts, monthly, t, kinds.get(cid) == "organization")
        if f is None:
            continue
        ids.append(cid)
        x.append(f)
        if with_labels:
            gave, total = _label(days, amounts, t)
            y.append(gave)
            dollars.append(total)
    return ids, np.array(x, dtype=float).reshape(-1, len(FEATURES)), np.array(y), np.array(dollars)


def _fit_chance(x: np.ndarray, y: np.ndarray):
    from sklearn.calibration import CalibratedClassifierCV
    from sklearn.ensemble import HistGradientBoostingClassifier

    base = HistGradientBoostingClassifier(max_depth=3, max_iter=150, learning_rate=0.06, l2_regularization=1.0, random_state=0)
    model = CalibratedClassifierCV(base, method="isotonic", cv=3)
    model.fit(x, y)
    return model


def _fit_amount(x: np.ndarray, dollars: np.ndarray):
    from sklearn.ensemble import GradientBoostingRegressor

    target = np.log1p(dollars)
    return {q: GradientBoostingRegressor(loss="quantile", alpha=q, n_estimators=150, max_depth=3, learning_rate=0.06,
                                         subsample=0.8, random_state=0).fit(x, target)
            for q in (0.25, 0.5, 0.75)}


def _round_money(v: float) -> int:
    step = 5 if v < 100 else 25 if v < 1000 else 100 if v < 10000 else 500
    return int(max(step, round(v / step) * step))


def _still_active(history: dict, as_of: int) -> dict[str, int]:
    """BG/NBD: the chance a donor has not stopped giving for good. Returns {} if the model does not fit."""
    try:
        import pandas as pd
        from lifetimes import BetaGeoFitter

        rows = []
        for cid, (days, _, _) in history.items():
            d = days[days <= as_of]
            if len(d) == 0:
                continue
            unique_days = np.unique(d)
            rows.append((cid, len(unique_days) - 1, float(unique_days[-1] - unique_days[0]), float(as_of - unique_days[0])))
        frame = pd.DataFrame(rows, columns=["id", "frequency", "recency", "T"]).set_index("id")
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            fitter = BetaGeoFitter(penalizer_coef=0.01).fit(frame["frequency"], frame["recency"], frame["T"])
            alive = fitter.conditional_probability_alive(frame["frequency"], frame["recency"], frame["T"])
        return {cid: int(round(100 * float(p))) for cid, p in zip(frame.index, np.asarray(alive)) if np.isfinite(p)}
    except Exception:
        return {}


def build_model(data: DonorData, as_of: str) -> dict:
    """Trains on the loaded history and returns per-donor predictions plus a plain-words report."""
    history = _history(data)
    kinds = {d["constituent_id"]: d["kind"] for d in data.donors}
    if not history:
        return {"byDonor": {}, "report": {"available": False, "why": "There are no dollar gifts in the files."}}

    t_now = _ordinal(as_of)
    first_day = min(days[0] for days, _, _ in history.values())
    last_data_day = max(days[-1] for days, _, _ in history.values())
    # The last date whose 60-day window is fully inside the data.
    last_labelled = min(t_now, last_data_day) - HORIZON_DAYS
    snapshots = list(range(first_day + MIN_HISTORY_DAYS, last_labelled + 1, SNAPSHOT_STEP_DAYS))

    def stack(ts: list[int]):
        parts = [_snapshot(history, kinds, t, True) for t in ts]
        parts = [p for p in parts if len(p[0])]
        if not parts:
            return np.empty((0, len(FEATURES))), np.array([]), np.array([])
        return np.vstack([p[1] for p in parts]), np.concatenate([p[2] for p in parts]), np.concatenate([p[3] for p in parts])

    x_all, y_all, dollars_all = stack(snapshots)
    if len(y_all) < MIN_TRAINING_ROWS or y_all.sum() < 30 or y_all.sum() == len(y_all):
        return {"byDonor": {}, "report": {"available": False,
                                          "why": "There is not enough gift history in these files to learn from (about two years is needed)."}}

    # ---- Back-test: stand on the same date last year, knowing only what was known then.
    report: dict = {"available": True, "horizonDays": HORIZON_DAYS, "trainingExamples": int(len(y_all)),
                    "learnedFrom": "the gift history in the loaded files"}
    t_test = t_now - 365
    train_ts = [t for t in snapshots if t + HORIZON_DAYS <= t_test]
    x_train, y_train, dollars_train = stack(train_ts)
    if t_test + HORIZON_DAYS <= last_data_day and len(y_train) >= MIN_TRAINING_ROWS and 30 <= y_train.sum() < len(y_train):
        from sklearn.metrics import roc_auc_score

        ids_test, x_test, y_test, dollars_test = _snapshot(history, kinds, t_test, True)
        chance_model = _fit_chance(x_train, y_train)
        p_test = chance_model.predict_proba(x_test)[:, 1]
        order = np.argsort(-p_test, kind="stable")
        top20, top_tenth = order[:20], order[: max(1, len(order) // 10)]
        recency_order = np.argsort(x_test[:, 0], kind="stable")  # a simple rule to beat: most recent donors first
        test: dict = {
            "asOf": date.fromordinal(t_test).isoformat(),
            "donors": int(len(y_test)),
            "gaveWithin60Days": int(y_test.sum()),
            "shareWhoGavePct": int(round(100 * y_test.mean())),
            "top20WhoGave": int(y_test[top20].sum()),
            "top20ByMostRecentGiftWhoGave": int(y_test[recency_order[:20]].sum()),
            "topTenthShareOfDollarsPct": int(round(100 * dollars_test[top_tenth].sum() / dollars_test.sum())) if dollars_test.sum() > 0 else None,
            "rankingScore": round(float(roc_auc_score(y_test, p_test)), 2) if 0 < y_test.sum() < len(y_test) else None,
        }
        # Monthly donors are easy: they give every month. The harder test is everyone else.
        one_off = x_test[:, FEATURES.index("monthly_gift_recently")] == 0
        if one_off.sum() >= 50:
            order_one_off = [i for i in order if one_off[i]][:20]
            test["withoutMonthlyDonors"] = {
                "donors": int(one_off.sum()),
                "shareWhoGavePct": int(round(100 * y_test[one_off].mean())),
                "top20WhoGave": int(y_test[order_one_off].sum()),
            }
        gave_train, gave_test = y_train == 1, y_test == 1
        if gave_train.sum() >= 100 and gave_test.sum() >= 20:
            amount_models = _fit_amount(x_train[gave_train], dollars_train[gave_train])
            low = np.expm1(amount_models[0.25].predict(x_test[gave_test]))
            high = np.expm1(amount_models[0.75].predict(x_test[gave_test]))
            actual = dollars_test[gave_test]
            test["giftRangeHitPct"] = int(round(100 * float(((actual >= low) & (actual <= high)).mean())))
        try:
            from sklearn.inspection import permutation_importance

            importance = permutation_importance(chance_model, x_test, y_test, scoring="roc_auc", n_repeats=5, random_state=0)
            seen, drivers = set(), []
            for i in np.argsort(-importance.importances_mean):
                label = FEATURE_LABELS[FEATURES[i]]
                if importance.importances_mean[i] > 0.002 and label not in seen:
                    seen.add(label)
                    drivers.append(label)
            test["whatMatteredMost"] = drivers[:5]
        except Exception:
            pass
        report["backTest"] = test
    else:
        report["backTest"] = None
        report["backTestWhy"] = "The files do not go back far enough to test against the same date last year."

    # ---- Final models: learn from everything up to the as-of date, then score today.
    chance_model = _fit_chance(x_all, y_all)
    gave_all = y_all == 1
    amount_models = _fit_amount(x_all[gave_all], dollars_all[gave_all]) if gave_all.sum() >= 100 else None
    ids_now, x_now, _, _ = _snapshot(history, kinds, t_now, False)
    p_now = chance_model.predict_proba(x_now)[:, 1] if len(ids_now) else np.array([])
    alive = _still_active(history, t_now)
    report["stillActiveModel"] = bool(alive)

    by_donor = {}
    for i, cid in enumerate(ids_now):
        entry: dict = {"chance60Pct": int(round(100 * float(p_now[i]))), "stillActivePct": alive.get(cid)}
        if amount_models is not None:
            row = x_now[i : i + 1]
            low, likely, high = (float(np.expm1(amount_models[q].predict(row)[0])) for q in (0.25, 0.5, 0.75))
            low, likely, high = sorted((max(1.0, low), max(1.0, likely), max(1.0, high)))
            entry.update({"giftLow": _round_money(low), "giftLikely": _round_money(likely), "giftHigh": _round_money(high),
                          "expected60": int(round(float(p_now[i]) * likely))})
        by_donor[cid] = entry
    return {"byDonor": by_donor, "report": report}
