"""Tests for the prediction model (logic/models.py). All data is the invented sample or made up here."""

import csv
import inspect
import time
from collections import Counter
from pathlib import Path

import numpy as np
import pytest

from data.files import DonorData, read_folder
from logic import models
from logic.models import build_model

SAMPLE = Path(__file__).resolve().parent.parent / "public" / "sample"
AS_OF = "2026-12-11"
VERDICTS = ("not enough history to test", "no better than a simple rule",
            "better than a simple rule for monthly donors only", "better than a simple rule")


@pytest.fixture(scope="module")
def data():
    return read_folder(SAMPLE)


@pytest.fixture(scope="module")
def built(data):
    return build_model(data, AS_OF)


def _index(data, contacts=None):
    ids, gifts = models._gift_events(data)
    index = {cid: i for i, cid in enumerate(ids)}
    contact_events, _ = models._contact_events(data.contacts if contacts is None else contacts, index)
    is_org = np.zeros(len(ids))
    return ids, index, gifts, contact_events, is_org


# ---- 1. No mis-specified calibration: plain boosting for ranking, percentages tuned in time order.

def test_no_cross_validated_calibration_wrapper():
    source = inspect.getsource(models)
    assert "CalibratedClassifierCV" not in source
    fitted = models._fit_chance(np.random.RandomState(0).random_sample((400, len(models.FEATURES))), np.arange(400) % 5 == 0)
    assert type(fitted).__name__ == "HistGradientBoostingClassifier"


def test_percentages_are_tuned_on_later_dates_than_the_learning(data):
    _, _, gifts, contacts, is_org = _index(data)
    snapshots = list(range(int(gifts.day.min()) + 180, models._ordinal("2026-10-01"), 30))
    rows = models._Rows(gifts, contacts, is_org, snapshots)
    stand_at = models._ordinal(AS_OF)
    finished, earlier, recent = models._time_split(rows, stand_at)
    assert earlier.any() and recent.any()
    assert rows.t[earlier].max() + models.HORIZON_DAYS <= rows.t[recent].min()
    assert rows.t[recent].max() + models.HORIZON_DAYS <= stand_at
    assert not (earlier & recent).any() and not (recent & ~finished).any()


# ---- 2. Per donor: a band and a rank, not a shaky percentage.

def test_each_donor_gets_a_band_and_a_rank(built):
    by_donor = built["byDonor"]
    assert len(by_donor) > 800
    n = len(by_donor)
    ranks = sorted(v["rank"] for v in by_donor.values())
    assert ranks == list(range(1, n + 1)) and all(v["rankOf"] == n for v in by_donor.values())
    bands = Counter(v["band"] for v in by_donor.values())
    assert set(bands) == {"high", "medium", "low"}
    assert bands["high"] == int(np.ceil(n * 0.10)) and bands["high"] + bands["medium"] == int(np.ceil(n * 0.40))
    # A better rank always means an equal or better band.
    order = {"high": 0, "medium": 1, "low": 2}
    by_rank = sorted(by_donor.values(), key=lambda v: v["rank"])
    assert all(order[a["band"]] <= order[b["band"]] for a, b in zip(by_rank, by_rank[1:]))
    for v in by_donor.values():
        assert "stillActivePct" not in v and "expected60" not in v
        assert v["giftLow"] <= v["giftLikely"] <= v["giftHigh"]


def test_percentage_only_when_the_back_test_supports_it(built):
    report = built["report"]
    values = [v["chance60Pct"] for v in built["byDonor"].values()]
    if report["percentShown"]:
        assert all(0 <= v <= 100 for v in values)
    else:
        assert all(v is None for v in values)
        assert "band" in report["percentWhy"]
    # The raw figure is in the report only, next to what really happened.
    for row in report["predictedVersusActual"]["byDate"]:
        assert set(row) == {"asOf", "predictedPct", "percentagePct", "actualPct"}


def test_percentage_is_withheld_when_it_missed(monkeypatch, data):
    monkeypatch.setattr(models, "PERCENT_TOLERANCE", 0.0)
    out = build_model(data, AS_OF)
    assert out["report"]["percentShown"] is False
    assert all(v["chance60Pct"] is None for v in out["byDonor"].values())


def test_percentage_is_shown_when_it_was_close(monkeypatch, data):
    monkeypatch.setattr(models, "PERCENT_TOLERANCE", 10.0)
    out = build_model(data, AS_OF)
    assert out["report"]["percentShown"] is True
    assert all(0 <= v["chance60Pct"] <= 100 for v in out["byDonor"].values())


# ---- 3. Back-test on several dates, against simple rules, with a plain verdict.

def test_back_test_runs_on_several_dates_with_a_verdict(built):
    report = built["report"]
    assert report["available"] is True
    assert report["testedDates"] >= 3 == models.MIN_BACKTEST_DATES
    assert report["verdict"].startswith(f"tested on {report['testedDates']} dates: ")
    assert report["verdict"].split(": ", 1)[1] in VERDICTS
    assert report["backTestWhy"] == report["verdict"]
    dates = [t["asOf"] for t in report["backTests"]]
    assert dates == sorted(dates) and len(set(dates)) == len(dates)
    assert all("2025-12-11" <= d <= "2026-10-12" for d in dates)  # in the last 12 months, with a full 60 days after
    summary = report["backTestSummary"]
    for group in ("allDonors", "withoutMonthlyDonors"):
        s = summary[group]
        assert 0 <= s["modelScore"] <= 1 and s["baseRatePct"] > 0
        assert set(s["simpleRules"]) == {"gave in these same weeks last year", "most recent gift first"}
        assert s["strongestSimpleRule"] in s["simpleRules"]
        assert s["modelTopTenthGavePct"] is not None
    assert "ranking score" in report["verdictDetail"] and "Leaving out monthly donors" in report["verdictDetail"]
    bands = report["predictedVersusActual"]["byBand"]
    assert bands["high"]["gavePct"] >= bands["low"]["gavePct"]


def _fake_test(gave, donors=1000, model=0.8, rule=0.6, monthly_gave=None):
    def group(g, d):
        return {"donors": d, "gave": g, "modelScore": model, "topTenthGave": g // 2, "topTenthSize": d // 10,
                "rules": {"gave in these same weeks last year": {"score": rule, "topTenthGave": g // 4},
                          "most recent gift first": {"score": 0.55, "topTenthGave": g // 5}}}
    return {"all": group(gave, donors), "withoutMonthly": group(monthly_gave if monthly_gave is not None else gave, donors)}


def test_verdict_never_claims_skill_from_a_small_count():
    # Twenty donors on one date: not enough to say anything.
    verdict, detail, _ = models._verdict([_fake_test(gave=5, donors=20)])
    assert verdict == "not enough history to test" and "3 are needed" in detail
    verdict, _, _ = models._verdict([_fake_test(gave=10, donors=20)] * 4)
    assert verdict == "not enough history to test"


def test_verdict_wording():
    assert models._verdict([_fake_test(gave=200)] * 4)[0] == "tested on 4 dates: better than a simple rule"
    no_better = [_fake_test(gave=200, model=0.61, rule=0.6)] * 4
    assert models._verdict(no_better)[0] == "tested on 4 dates: no better than a simple rule"
    # Better overall, but too few non-monthly givers to show it for them.
    monthly_only = [_fake_test(gave=200, monthly_gave=10)] * 4
    assert models._verdict(monthly_only)[0] == "tested on 4 dates: better than a simple rule for monthly donors only"


def test_too_little_history_is_said_plainly(data):
    recent = DonorData(donors=data.donors, gifts=[g for g in data.gifts if g["gift_date"] >= "2026-09-01"], contacts=data.contacts)
    out = build_model(recent, AS_OF)
    assert out["report"]["available"] is False and "history" in out["report"]["why"]
    assert build_model(DonorData(), AS_OF)["report"]["available"] is False


# ---- 4. Learning from contacts: features from the past only, and an honest comparison.

def test_no_feature_uses_anything_after_the_snapshot_date(data):
    """Adding gifts and contacts after day t must not change any input at day t."""
    t = models._ordinal("2025-12-11")
    contacts = [dict(c, kind="call", reached=True) for c in data.contacts]
    _, _, gifts, contact_events, is_org = _index(data, contacts)
    before_donors, before = models._snapshot(gifts, contact_events, is_org, t)

    later_gifts = [dict(g, gift_id=f"F{i}", gift_date=d) for i, g in enumerate(data.gifts)
                   for d in ("2025-12-12", "2026-03-01") if g["gift_date"] <= "2025-12-11"]
    later_contacts = [{"constituent_id": c["constituent_id"], "date": "2025-12-12", "kind": "call", "reached": True}
                      for c in contacts] + [{"constituent_id": g["constituent_id"], "date": "2026-01-05"} for g in later_gifts]
    future = DonorData(donors=data.donors, gifts=data.gifts + later_gifts, contacts=[])
    _, _, gifts2, contact_events2, is_org2 = _index(future, contacts + later_contacts)
    after_donors, after = models._snapshot(gifts2, contact_events2, is_org2, t)
    assert np.array_equal(before_donors, after_donors)
    assert np.array_equal(before, after, equal_nan=True)
    # The outcome, by contrast, does look ahead: that is what it is for.
    assert models._outcome(gifts2, after_donors, t)[0].sum() > models._outcome(gifts, before_donors, t)[0].sum()


def test_contact_features_are_built_from_contacts(data):
    t = models._ordinal("2026-06-01")
    cid = sorted({g["constituent_id"] for g in data.gifts if g["gift_date"] < "2026-01-01"})[0]
    rows = [{"constituent_id": cid, "date": "2026-05-22", "kind": "call", "reached": True},
            {"constituent_id": cid, "date": "2025-11-01T10:00:00"},           # activity-log style, kind and reached unknown
            {"constituent_id": cid, "date": "2026-05-30", "kind": "thank_you"},  # follows a gift: not outreach
            {"constituent_id": cid, "date": "not a date"},
            {"date": "2026-05-01"}]
    ids, index, gifts, contact_events, is_org = _index(data, rows)
    donors, x = models._snapshot(gifts, contact_events, is_org, t)
    row = x[list(donors).index(index[cid])]
    col = models._COL
    assert row[col["days_since_last_contact"]] == 10
    assert row[col["contacts_last_90_days"]] == 1
    assert row[col["contacts_last_12_months"]] == 2
    assert row[col["reached_last_12_months"]] == 1
    others = x[np.array(donors) != index[cid]]
    assert np.isnan(others[:, col["days_since_last_contact"]]).all()


def test_no_contact_history_gives_constant_harmless_features(data):
    _, _, gifts, contact_events, is_org = _index(data, [])
    _, x = models._snapshot(gifts, contact_events, is_org, models._ordinal("2026-06-01"))
    for name in models.CONTACT_FEATURES[1:]:
        assert (x[:, models._COL[name]] == 0).all()
    assert np.isnan(x[:, models._COL["days_since_last_contact"]]).all()
    out = build_model(data, AS_OF, contacts=[])
    comparison = out["report"]["contactComparison"]
    assert out["report"]["usesContacts"] is False
    assert comparison["available"] is False and comparison["contactsNeeded"] == models.MIN_CONTACT_GROUP
    assert "more contacted donors are needed" in comparison["text"]


def test_contact_comparison_wording(built):
    comparison = built["report"]["contactComparison"]
    assert built["report"]["usesContacts"] is True
    if comparison["available"]:
        assert comparison["contactedDonors"] >= 50 and comparison["notContactedDonors"] >= 50
        assert comparison["text"].startswith("donors who were contacted gave ")
        assert f"{comparison['contactedGavePct']}% against {comparison['similarNotContactedGavePct']}%" in comparison["text"]
        assert comparison["text"].endswith("This is a comparison, not proof the contact caused the gift.")
    else:
        assert comparison["contactsNeeded"] > 0


def test_contact_comparison_needs_fifty_in_each_group():
    rng = np.random.RandomState(1)
    p = rng.random_sample(500)
    y = (rng.random_sample(500) < p).astype(int)
    few = np.zeros(500, dtype=bool)
    few[:30] = True
    out = models._contact_comparison([{"_detail": (None, None, None, y, None, p), "_contacted": few}], 30)
    assert out["available"] is False and out["contactsNeeded"] == 20
    many = np.zeros(500, dtype=bool)
    many[::4] = True
    out = models._contact_comparison([{"_detail": (None, None, None, y, None, p), "_contacted": many}], 125)
    assert out["available"] is True and out["contactedDonors"] == 125


# ---- 5. Speed: time grows with the data, not faster.

def _copies(tmp_path: Path, copies: int) -> Path:
    for name in ("p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv"):
        with open(SAMPLE / name, newline="", encoding="utf-8") as f:
            rows = list(csv.reader(f))
        head = rows[0]
        id_cols = [head.index(c) for c in ("constituent_id", "gift_id") if c in head]
        with open(tmp_path / name, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(head)
            for k in range(copies):
                for r in rows[1:]:
                    r = list(r)
                    for c in id_cols:
                        r[c] = f"Z{k:02d}{r[c]}"
                    w.writerow(r)
    return tmp_path


def test_a_five_times_larger_file_is_still_quick(tmp_path):
    big = read_folder(_copies(tmp_path, 5))
    assert len(big.donors) > 4000
    start = time.perf_counter()
    out = build_model(big, AS_OF)
    assert time.perf_counter() - start < 30
    assert out["report"]["available"] is True and len(out["byDonor"]) > 4000


# ---- 6. No "still active" figure and no lifetimes package.

def test_still_active_model_is_gone(built):
    assert "lifetimes" not in inspect.getsource(models)
    assert "stillActiveModel" not in built["report"]


# ---- 7. Same input, same output.

def test_same_input_gives_the_same_output(data, built):
    again = build_model(data, AS_OF)
    assert again == built
    shuffled = DonorData(donors=data.donors[::-1], gifts=data.gifts[::-1], contacts=data.contacts[::-1])
    assert build_model(shuffled, AS_OF) == built
