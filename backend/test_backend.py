"""Tests for the Python back end, run on the invented sample files."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.app import app
from data.files import read_files, read_folder
from logic.engine import analyze
from logic.formula import build_call_lists, tracking_counts

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "public" / "sample"
# "Today" is the computer's date now, so every test that checks numbers stands on one fixed day: the day the
# sample's expectations were worked out for.
AS_OF = "2026-12-11"
PIN = {"asOf": AS_OF}


@pytest.fixture(scope="module")
def data():
    return read_folder(SAMPLE)


@pytest.fixture(scope="module")
def result(data):
    return analyze(data, PIN)


def test_reads_the_sample(data):
    assert (len(data.donors), len(data.gifts), len(data.contacts), len(data.capacity)) == (906, 3021, 675, 906)
    assert data.warnings == []
    assert sum(d["do_not_solicit"] for d in data.donors) == 33
    assert "zip" not in data.donors[0]
    assert "zip" in next(f for f in data.files if f["kind"] == "donors")["droppedColumns"]


def test_two_value_formula(data):
    """Likelihood and Size are 0 to 100, built from categories, and priority is their product over 100."""
    lists = build_call_lists(data, PIN)
    assert lists["formula"] == "Priority = Likelihood x Size / 100"
    # Everyone who has ever given and is not resting, not do-not-solicit and not just contacted.
    # Seven donors said "will give at year end" in the past year with no gift since: they wait on the promise until
    # Dec 15 (lists.waiting), so 5 leave the list (604 -> 599) and 2 who were also quiet leave contactedRecently.
    assert len(lists["all"]) == 599 and len(lists["thisWeek"]) == 20
    # A letter or email now starts the quiet period too (only calls, meetings and tours did), so the sample's 46
    # recent thank-you cards count 39 more donors as "contacted recently". Those 39 had already given this year,
    # so they were off the lists before as well (noSituation 255 -> 216); the lists themselves are unchanged.
    assert lists["leftOut"] == {"doNotSolicit": 33, "contactedRecently": 42, "gaveRecently": 9, "noSituation": 216,
                                "waitingOnPromise": 7}
    for r in lists["all"]:
        assert 0 <= r["likelihood"] <= 100 and 0 <= r["size"] <= 100
        assert r["priority"] == pytest.approx(r["likelihood"] * r["size"] / 100, abs=0.051)
        cats = r["categories"]
        assert set(cats) == {"givingHabit", "timing", "connection", "pastGiving", "capacity"}
        for cat in cats.values():
            known = [i["score"] for i in cat["items"] if i["score"] is not None]
            assert all(0 <= v <= 100 for v in known)
            # A category's score is the average of the items that have data; a blank is never a zero.
            # (Capacity shows a bar pulled toward the middle when few signs are known; the plain average is kept beside it.)
            assert cat.get("knownSignsScore", cat["score"]) == (None if not known else pytest.approx(sum(known) / len(known), abs=0.51))
    priorities = [r["priority"] for r in lists["all"]]
    assert priorities == sorted(priorities, reverse=True)


def test_blank_capacity_does_not_punish_a_donor(data):
    """A donor with no capacity row keeps a Size from past giving alone."""
    stripped = read_files([])
    stripped.donors, stripped.gifts, stripped.contacts, stripped.capacity = data.donors, data.gifts, data.contacts, []
    with_file = {r["constituent_id"]: r for r in build_call_lists(data, PIN)["all"]}
    without = {r["constituent_id"]: r for r in build_call_lists(stripped, PIN)["all"]}
    assert set(with_file) == set(without)
    for r in without.values():
        assert all(not i["invented"] for i in r["categories"]["capacity"]["items"])
        assert r["size"] > 0 or r["categories"]["pastGiving"]["score"] in (None, 0)


def test_weights_are_sliders(data):
    base = build_call_lists(data, PIN)
    timing_only = build_call_lists(data, {**PIN, "weights": {"givingHabit": 0, "connection": 0, "timing": 100}})
    for r in timing_only["all"]:
        assert r["likelihood"] == (r["categories"]["timing"]["score"] or 0)
    assert [r["constituent_id"] for r in timing_only["all"]] != [r["constituent_id"] for r in base["all"]]
    # Turning a weight to zero for a category never raises an error and never drops a donor.
    assert len(build_call_lists(data, {**PIN, "weights": {"capacity": 0}})["all"]) == len(base["all"])


def test_chance_always_shows_enough_similar_donors(data):
    lists = build_call_lists(data, PIN)
    with_chance = [r for r in lists["all"] if r["chance"]]
    assert len(with_chance) > 300
    for r in with_chance:
        # At least 50 similar donors behind every figure (was 20), and a range when there are under 100.
        assert r["chance"]["similarCount"] >= 50 and 0 <= r["chance"]["percent"] <= 100
        assert (r["chance"]["lowPercent"] is not None) == (r["chance"]["similarCount"] < 100)
        if r["likelyGift"] is not None and r["situation"] != "first_gift_this_season":
            assert r["expectedValue"] == round(r["likelyGift"] * r["chance"]["percent"] / 100 + 1e-9) or abs(
                r["expectedValue"] - r["likelyGift"] * r["chance"]["percent"] / 100) <= 0.5
        if r["situation"] == "first_gift_this_season":
            # A new donor is welcomed, not asked: no expected dollars at all (blank, never $0), and no ask.
            assert r["expectedValue"] is None and r["suggestedAsk"] is None


def test_lists_follow_the_rules(data):
    lists = build_call_lists(data, PIN)
    assert sum(r["isNewDonor"] for r in lists["thisWeek"]) >= 2
    assert sum(r["kind"] == "organization" for r in lists["thisWeek"]) >= 3
    donors = {d["constituent_id"]: d for d in data.donors}
    for r in lists["forDirector"]:
        d = donors[r["constituent_id"]]
        assert d["constituent_type"] == "Foundation" or "director" in (d["assigned_to"] or "").lower()
    assert sorted(t["constituent_id"] for t in lists["thankFirst"]) == sorted(
        ["C104311", "C104483", "C105937", "C106078", "C106150", "C106311", "C106405", "C107380", "C107549"])
    flagged = next(r for r in lists["all"] if r["constituent_id"] == "C106237")
    assert flagged["checkStatus"] is True and flagged["reason"].startswith("Check status")
    shuffled = read_files([])
    shuffled.donors, shuffled.gifts, shuffled.contacts, shuffled.capacity = data.donors[::-1], data.gifts[::-1], data.contacts[::-1], data.capacity
    assert [r["constituent_id"] for r in build_call_lists(shuffled, PIN)["thisWeek"]] == [r["constituent_id"] for r in lists["thisWeek"]]


def test_do_not_solicit_and_recent_contacts_never_appear(data, result):
    dns = {d["constituent_id"] for d in data.donors if d["do_not_solicit"]}
    listed = {r["constituent_id"] for r in result["lists"]["all"]}
    assert not (dns & listed)
    assert not ({"C106373", "C106384", "C106401", "C106413", "C106437"} & listed)


def test_model_predictions_are_sane(result):
    report = result["modelReport"]
    assert report["available"] is True
    back = report["backTest"]
    assert back["donors"] > 500 and 0 < back["gaveWithin60Days"] < back["donors"]
    # The model reworked (test_models.py tests it in depth): skill is judged on many dates against the stronger
    # simple rule, not on one top-20 count, and the verdict is one of four plain sentences.
    assert report["verdict"] == "not enough history to test" or report["verdict"].startswith("tested on ")
    assert report["testedDates"] >= 3 and report["backTestSummary"]["allDonors"]
    with_model = [r for r in result["lists"]["all"] if r["model"]]
    assert len(with_model) > 300
    for r in with_model:
        m = r["model"]
        assert m["band"] in ("high", "medium", "low") and 1 <= m["rank"] <= m["rankOf"]
        # A percentage only when it passed its accuracy check on the test dates (on the sample it does not).
        assert m["chance60Pct"] is None if not report["percentShown"] else 0 <= m["chance60Pct"] <= 100
        assert m["giftLow"] <= m["giftLikely"] <= m["giftHigh"]
        assert "stillActivePct" not in m


def test_model_is_repeatable(data):
    a, b = analyze(data, PIN), analyze(data, PIN)
    assert [r["model"] for r in a["lists"]["all"]] == [r["model"] for r in b["lists"]["all"]]


def test_too_little_history_says_so_plainly(data):
    recent = [g for g in data.gifts if g["gift_date"] >= "2026-09-01"]
    small = read_files([])
    small.donors, small.gifts, small.contacts = data.donors, recent, data.contacts
    out = analyze(small, PIN)
    assert out["modelReport"]["available"] is False and "history" in out["modelReport"]["why"]
    assert out["lists"]["all"] is not None  # the formula still works without the model


def test_tracking_matches_the_plan(data):
    meetings = next(t for t in tracking_counts(data, "2026-12-11") if t["contact_type"] == "Meeting")
    assert (meetings["followedByGift"], meetings["contacts"]) == (5, 23)


def test_excel_gives_the_same_data_as_csv(data, tmp_path):
    from openpyxl import Workbook

    import csv

    files = []
    for name in ("p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "capacity_invented.csv"):
        book = Workbook()
        sheet = book.active
        with open(SAMPLE / name, newline="", encoding="utf-8") as f:
            for row in csv.reader(f):
                sheet.append(row)
        path = tmp_path / name.replace(".csv", ".xlsx")
        book.save(path)
        files.append((path.name, path.read_bytes()))
    from_excel = read_files(files)
    assert from_excel.donors == data.donors and from_excel.gifts == data.gifts and from_excel.contacts == data.contacts


def test_answer_keys_are_never_opened(tmp_path):
    (tmp_path / "p4b_ANSWER_KEY_x.csv").write_text("constituent_id,gift_date,amount\nC1,2026-01-01,5\n")
    assert read_folder(tmp_path).gifts == []


def test_service_runs_locally_and_does_not_leak():
    client = TestClient(app)
    assert client.get("/health").json()["ok"] is True
    files = [("files", (p.name, p.read_bytes(), "text/csv")) for p in sorted(SAMPLE.glob("*.csv"))]
    response = client.post("/analyze", files=files, data={"settings": json.dumps({"listSize": 10, **PIN}), "model": "false"})
    assert response.status_code == 200
    body = response.json()
    assert len(body["lists"]["thisWeek"]) == 10
    assert all("likelihood" in r and "size" in r for r in body["lists"]["thisWeek"])
    # The answer no longer repeats lists.all as "everyone": everyoneElse carries only the donors left off for a
    # recent contact, so the board can still show their cards in Contacted and Responded.
    assert "everyone" not in body
    listed = {r["constituent_id"] for r in body["lists"]["all"]}
    others = {r["constituent_id"] for r in body["everyoneElse"]}
    assert not (listed & others) and 0 < len(others) <= body["lists"]["leftOut"]["contactedRecently"]
    assert body["modelReport"]["available"] is False
    # A bad request gets a plain message, never file contents or a stack trace.
    bad = client.post("/analyze", files=files[:1], data={"settings": "{not json"})
    assert bad.status_code == 400 and bad.json() == {"detail": "Settings could not be read."}
    # Only the tool's own page may call it from a browser.
    cors = client.get("/health", headers={"Origin": "https://example.com"})
    assert "access-control-allow-origin" not in cors.headers
    ok = client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3000"


# ---------------------------------------------------------------- exports and the activity log


def _rows(built):
    import csv
    import io

    return list(csv.reader(io.StringIO(built["content"].decode("utf-8"))))


def test_file_for_claude_keeps_ids_and_real_values_but_never_names(data):
    """The food bank's rule: names, addresses and contact details stay out; work on donor IDs and giving patterns."""
    import re

    from data import exports

    lists = build_call_lists(data, PIN)
    built = exports.file_for_claude(lists, data.donors)
    assert built["hasNames"] is False and built["fileName"].endswith("no-names.csv")
    text = built["content"].decode("utf-8")
    lower = text.lower()
    assert sum(1 for d in data.donors if d["display_name"].lower() in lower) == 0  # a count, so a failure never prints a name
    assert not re.search(r"\b77\d{3}\b", text)  # no ZIP codes
    rows = _rows(built)
    assert rows[0] == exports.CLAUDE_COLUMNS
    assert not ({"display_name", "zip", "has_email", "has_phone", "assigned_to"} & set(rows[0]))
    assert len(rows) - 1 == len(lists["thankFirst"]) + len(lists["all"]) + len(lists["gaveThisYear"])
    first = lists["thisWeek"][0]
    row = next(r for r in rows if r[0] == first["constituent_id"] and r[1] == "To contact")
    col = {name: row[i] for i, name in enumerate(rows[0])}
    # The real values, not bands.
    assert float(col["priority"]) == first["priority"] and int(col["likelihood"]) == first["likelihood"]
    assert int(col["yearly_value"]) == first["yearlyValue"] and col["last_gift_date"] == first["lastGiftDate"]
    assert col["reason"] == first["reason"]
    # Capacity notes describe a person's property, so they stay out.
    assert "home value" not in lower and "properties" not in lower


def test_deidentified_file_for_claude_uses_random_codes_and_bands(data, tmp_path):
    import re

    from data import claude_codes, exports

    lists = build_call_lists(data, PIN)
    ids = ([t["constituent_id"] for t in lists["thankFirst"]] + [r["constituent_id"] for r in lists["all"]]
           + [r["constituent_id"] for r in lists["gaveThisYear"]])
    codes = claude_codes.codes_for(ids, tmp_path / "codes.json")
    assert len(set(codes.values())) == len(set(ids)) and all(re.match(r"^D-[A-Z2-9]{6}$", c) for c in codes.values())
    # The same donor keeps the same code next week; a new donor gets a new one.
    again = claude_codes.codes_for(ids[:5] + ["C999999"], tmp_path / "codes.json")
    assert all(again[i] == codes[i] for i in ids[:5]) and again["C999999"] not in codes.values()
    # The code is random, not worked out from the ID.
    assert not any(cid[1:] in code for cid, code in codes.items())

    built = exports.file_for_claude(lists, data.donors, "deidentified", codes)
    text = built["content"].decode("utf-8")
    lower = text.lower()
    assert sum(1 for d in data.donors if d["display_name"].lower() in lower or d["constituent_id"].lower() in lower) == 0
    assert not re.search(r"\b20\d\d-\d\d-\d\d\b|[A-Z][a-z]{2} \d{1,2}, 20\d\d", text)  # no dates
    rows = _rows(built)
    assert rows[0] == exports.CLAUDE_COLUMNS_DEIDENTIFIED
    assert all(re.match(r"^D-[A-Z2-9]{6}$", row[0]) for row in rows[1:])
    # The staff list carries the same code, so Claude's output can be matched back.
    staff = _rows(exports.this_week_file(lists, "csv", codes))
    at = staff[0].index("code_in_file_for_claude")
    assert {row[at] for row in staff[1:]} == {row[0] for row in rows[1:]}


def test_file_for_claude_refuses_to_build_with_a_name_in_it(data):
    from data import exports

    lists = build_call_lists(data, PIN)
    first = lists["all"][0]
    leaky = {**lists, "all": [{**first, "factors": [{"group": "connection", "label": first["display_name"], "boost": 0.1, "invented": False}]}]
             + lists["all"][1:]}
    # A label that is not one of the tool's own sentences is dropped before the file is built, so the name never gets in.
    # (The last check that refuses a name is tested on its own in test_file_for_claude.py.)
    for detail in ("full", "deidentified"):
        assert first["display_name"].lower().encode() not in exports.file_for_claude(leaky, data.donors, detail)["content"].lower()


def test_staff_files_as_csv_and_excel(data):
    import csv
    import io

    from openpyxl import load_workbook

    from data import exports

    lists = build_call_lists(data, PIN)
    as_csv = exports.this_week_file(lists, "csv")
    assert as_csv["hasNames"] and "CONTAINS-NAMES" in as_csv["fileName"]
    rows = list(csv.reader(io.StringIO(as_csv["content"].decode("utf-8"))))
    assert rows[0][-5:] == ["decision", "decided_by", "contacted_on", "outcome", "notes"]
    assert len(rows) - 1 == len(lists["thankFirst"]) + len(lists["all"]) + len(lists["gaveThisYear"])
    assert any(row[3] == lists["thisWeek"][0]["display_name"] for row in rows)

    sheet = load_workbook(io.BytesIO(exports.this_week_file(lists, "xlsx")["content"])).active
    assert sheet.max_row == len(rows)
    assert [c.value for c in sheet[1]] == rows[0]

    # A note that looks like a formula is written as text in both formats, and never runs.
    risky = [{"id": "a", "constituent_id": lists["thisWeek"][0]["constituent_id"], "date": "2026-12-12", "step": "Contacted",
              "channel": "called", "result": "spoke", "notes": '=HYPERLINK("http://x")'}]
    text = exports.activities_file(risky, data.donors, "2026-12-11", "csv")["content"].decode("utf-8")
    assert "\"'=HYPERLINK" in text
    cell = load_workbook(io.BytesIO(exports.activities_file(risky, data.donors, "2026-12-11", "xlsx")["content"])).active["G2"]
    assert cell.data_type == "s" and cell.value == '=HYPERLINK("http://x")'


def test_activity_log_checks_what_it_saves(tmp_path):
    from data import activity_log

    path = tmp_path / "log.json"
    saved = activity_log.add({"constituent_id": "C104201", "date": "2026-12-12", "step": "Contacted", "channel": "called",
                              "result": "left_voicemail", "notes": "Call back Tuesday"}, path)
    assert saved["id"] and activity_log.load(path) == [saved]
    # Any ID the reader accepts is now accepted ("../x" too: an ID is never used as a file name); a control
    # character is still refused.
    for bad in ({"constituent_id": "C\x01", "date": "2026-12-12", "step": "Contacted"},
                {"constituent_id": "C1", "date": "12/12/2026", "step": "Contacted"},
                {"constituent_id": "C1", "date": "2026-12-12", "step": "Contacted", "channel": "fax"},
                {"constituent_id": "C1", "date": "2026-12-12", "step": "Contacted", "notes": "x" * 3000}):
        with pytest.raises(activity_log.BadActivity):
            activity_log.add(bad, path)
    assert len(activity_log.load(path)) == 1
    gifts = [{"constituent_id": "C104201", "gift_date": "2026-12-20", "amount": 50.0, "kind": "one_time"},
             {"constituent_id": "C104201", "gift_date": "2026-12-01", "amount": 99.0, "kind": "one_time"}]
    assert activity_log.with_gifts_since([saved], gifts)[0]["givenSinceContact"] == 50.0
    assert activity_log.clear(path) == 1 and activity_log.load(path) == []


def test_export_and_activity_calls(tmp_path, monkeypatch):
    from api import app as app_module
    from data import activity_log

    monkeypatch.setattr(activity_log, "LOG_PATH", tmp_path / "log.json")
    monkeypatch.setattr(activity_log.load, "__defaults__", (tmp_path / "log.json",))
    monkeypatch.setattr(activity_log.add, "__defaults__", (tmp_path / "log.json",))
    monkeypatch.setattr(activity_log.clear, "__defaults__", (tmp_path / "log.json",))
    monkeypatch.setattr(activity_log.replace_all, "__defaults__", (tmp_path / "log.json",))
    app_module._loaded.update({"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "result": None, "source": None})
    client = TestClient(app)

    assert client.get("/export/this-week").status_code == 409  # nothing loaded yet
    assert client.get("/sample", params={"model": "false"}).status_code == 200

    monkeypatch.setattr(app_module.claude_codes.codes_for, "__defaults__", (tmp_path / "codes.json",))
    full = client.get("/export/for-claude").text
    strict = client.get("/export/for-claude", params={"detail": "deidentified"}).text
    assert full.startswith('"constituent_id"') and "C106405" in full
    assert strict.startswith('"donor_code"') and "C106405" not in strict
    assert client.get("/export/for-claude", params={"detail": "everything"}).status_code == 400
    for kind, has_names in (("this-week", "yes"), ("activities", "yes"), ("for-claude", "no")):
        response = client.get(f"/export/{kind}")
        assert response.status_code == 200 and response.headers["x-has-names"] == has_names
        assert "attachment" in response.headers["content-disposition"]
    assert client.get("/export/this-week", params={"format": "xlsx"}).content[:2] == b"PK"
    assert client.get("/export/nope").status_code == 404
    assert client.get("/export/this-week", params={"format": "exe"}).status_code == 400

    posted = client.post("/activities", json={"constituent_id": "C106405", "date": "2026-11-01", "step": "Contacted", "channel": "emailed"})
    assert posted.status_code == 200
    listed = client.get("/activities").json()["activities"]
    assert len(listed) == 1 and listed[0]["givenSinceContact"] > 0  # C106405 gave on Nov 30
    assert client.post("/activities", json={"constituent_id": "C1", "date": "bad", "step": "x"}).status_code == 400
    whole = [{"id": "a1", "constituent_id": "C106405", "date": "2026-11-02", "step": "Responded", "channel": None, "result": None, "notes": ""}]
    assert client.put("/activities", json=whole).json() == {"saved": 1}
    assert [x["id"] for x in client.get("/activities").json()["activities"]] == ["a1"]
    assert client.put("/activities", json=[{"constituent_id": "C\x01", "date": "2026-11-02", "step": "x"}]).status_code == 400
    assert len(client.get("/activities").json()["activities"]) == 1  # a bad log replaces nothing
    assert client.delete("/activities").json() == {"cleared": 1}


def test_rerank_is_fast_and_keeps_the_model():
    import time

    from api import app as app_module

    app_module._loaded.update({"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "result": None, "source": None})
    client = TestClient(app)
    assert client.post("/rank", json={}).status_code == 409  # nothing loaded yet
    first = client.get("/sample").json()
    assert first["modelReport"]["available"] is True
    started = time.perf_counter()
    again = client.post("/rank", json={"weights": {"timing": 100, "givingHabit": 0, "connection": 0}, "listSize": 12}).json()
    assert time.perf_counter() - started < 2.0  # a slider move must not retrain the models
    assert len(again["lists"]["thisWeek"]) == 12
    assert again["modelReport"] == first["modelReport"]
    assert [r["model"] for r in again["lists"]["all"]][:5] != [None] * 5
    assert [r["constituent_id"] for r in again["lists"]["all"]] != [r["constituent_id"] for r in first["lists"]["all"]]
    # The exports follow the latest ranking.
    assert again["lists"]["thisWeek"][0]["constituent_id"] in client.get("/export/this-week").text
    # Settings that make no sense fall back to the defaults; they never crash the ranking or switch a category off.
    odd = client.post("/rank", json={"weights": "nonsense", "listSize": "many", "asOf": "12/11/2026"})
    assert odd.status_code == 200
    assert odd.json()["lists"]["weights"] == {"givingHabit": 40, "timing": 35, "connection": 25, "pastGiving": 60, "capacity": 40}
    # A date that cannot be read means today (it used to mean the fixed demo date), with a plain warning.
    from logic.formula import today_iso

    assert odd.json()["lists"]["asOf"] == today_iso() and len(odd.json()["lists"]["thisWeek"]) == 20
    assert any("could not be read" in w for w in odd.json()["warnings"])


def test_two_requests_at_once_both_answer():
    """A page can ask twice at the same moment. Both must answer, and the models are trained once."""
    import time
    from concurrent.futures import ThreadPoolExecutor

    from api import app as app_module

    app_module._loaded.update({"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "result": None, "source": None})
    client = TestClient(app)
    with ThreadPoolExecutor(max_workers=3) as pool:
        answers = list(pool.map(lambda _: client.get("/sample"), range(3)))
    assert [a.status_code for a in answers] == [200, 200, 200]
    assert all(a.json()["modelReport"]["available"] for a in answers)
    started = time.perf_counter()
    assert client.get("/sample").status_code == 200  # the same files again: nothing is retrained
    assert time.perf_counter() - started < 3.0


def test_six_months_rest_after_a_gift(data):
    """After a gift a donor is left alone for six months: not asked, and not put back on a list."""
    lists = build_call_lists(data, PIN)
    last_gift = {}
    for g in data.gifts:
        if g["amount"] > 0 and g["kind"] != "in_kind":
            last_gift[g["constituent_id"]] = max(last_gift.get(g["constituent_id"], ""), g["gift_date"])
    six_months_ago = "2026-06-11"  # 183 days before the as-of date, December 11
    assert lists["leftOut"]["gaveRecently"] == 9
    for r in lists["all"]:
        if r["situation"] in ("lapsed_two_years", "lapsed_one_year"):
            assert last_gift[r["constituent_id"]] <= six_months_ago, r["constituent_id"]
    # A failed monthly card and a first gift are not asks, so they still show.
    assert any(r["situation"] == "card_failed" for r in lists["all"])
    assert any(r["situation"] == "first_gift_this_season" for r in lists["all"])
    # Nobody who gave this fiscal year has had six months' rest by December, so that list is empty for now...
    assert lists["gaveThisYear"] == [] and lists["gaveThisYearCount"] == 0
    # ...and fills once they have. With a shorter rest the same donors come back, best first, never by mistake.
    sooner = build_call_lists(data, {**PIN, "restDaysAfterGift": 30})
    again = sooner["gaveThisYear"]
    assert 0 < len(again) == sooner["gaveThisYearCount"]  # the whole list, not the first 20
    donors = {d["constituent_id"]: d for d in data.donors}
    listed = {r["constituent_id"] for r in sooner["all"]}
    for r in again:
        d = donors[r["constituent_id"]]
        assert r["situation"] == "gave_this_year" and r["constituent_id"] not in listed
        assert not d["do_not_solicit"] and d["monthly_status"] != "Active"
        assert "2026-07-01" <= last_gift[r["constituent_id"]] <= "2026-11-11"
        assert r["reason"].startswith("Gave $") and "second gift" in r["reason"]
        assert r["chance"] is None or r["chance"]["similarCount"] >= 20
    assert [r["priority"] for r in again] == sorted((r["priority"] for r in again), reverse=True)
    assert build_call_lists(data, {**PIN, "restDaysAfterGift": 90})["gaveThisYearCount"] < sooner["gaveThisYearCount"]
    from data import exports

    assert b"Gave this year" in exports.this_week_file(sooner)["content"]
    assert again[0]["display_name"].lower().encode() not in exports.file_for_claude(sooner, data.donors)["content"].lower()


def test_reader_passes_phone_and_email_through_when_the_export_has_them():
    """A real export may carry phone and email columns under several names. They are kept, and reach each ranked donor."""
    header = "constituent_id,display_name,constituent_type,has_email,has_phone,do_not_solicit,{}\r\n"
    for phone_col, email_col in (("phone", "email"), ("Phone Number", "Email Address"), ("HOME_PHONE", "email_address"),
                                 ("mobile", "EMAIL"), ("phone_number", "Email")):
        text = header.format(f"{phone_col},{email_col}") + "C1,Test Donor,Individual,yes,yes,no,(936) 555-0142,donor.c1@example.org\r\n"
        data = read_files([("donors.csv", text.encode())])
        assert data.donors[0]["phone"] == "(936) 555-0142" and data.donors[0]["email"] == "donor.c1@example.org"
        dropped = next(f for f in data.files if f["kind"] == "donors")["droppedColumns"]
        assert phone_col not in dropped and email_col not in dropped


def test_reader_gives_null_phone_and_email_when_absent():
    text = "constituent_id,display_name,constituent_type,has_email,has_phone,do_not_solicit,phone\r\nC1,Test Donor,Individual,yes,yes,no,\r\n"
    data = read_files([("donors.csv", text.encode())])
    assert data.donors[0]["phone"] is None and data.donors[0]["email"] is None


def test_ranked_donors_carry_phone_and_email(data, result):
    donors = {d["constituent_id"]: d for d in data.donors}
    lists = result["lists"]
    rows = lists["all"] + lists["thankFirst"] + lists["thisWeek"] + result["everyone"]
    assert rows and all("phone" in r and "email" in r for r in rows)
    for r in rows:
        d = donors[r["constituent_id"]]
        assert r["phone"] == d["phone"] and r["email"] == d["email"]
    # The invented sample: a number only when the flag says one is on file, in the fictional 555-01xx range, emails at example.org.
    for d in data.donors:
        assert (d["phone"] is not None) == (d["has_phone"] is True)
        assert (d["email"] is not None) == (d["has_email"] is True)
        if d["phone"]:
            assert "555-01" in d["phone"]
        if d["email"]:
            assert d["email"] == f"donor.{d['constituent_id'].lower()}@example.org"


def test_file_for_claude_never_holds_phone_or_email(data):
    from data import exports

    lists = build_call_lists(data, PIN)
    assert any(d["phone"] for d in data.donors) and any(d["email"] for d in data.donors)  # the sample has them to leak
    for detail in ("full", "deidentified"):
        text = exports.file_for_claude(lists, data.donors, detail)["content"].decode("utf-8")
        assert "@" not in text and "555-01" not in text
        assert "phone" not in text.lower().split("\r\n")[0] and "email" not in text.lower().split("\r\n")[0]
        assert sum(1 for d in data.donors if (d["phone"] and d["phone"] in text) or (d["email"] and d["email"] in text)) == 0


def test_state_survives_a_page_refresh(tmp_path, monkeypatch):
    """After a refresh the page asks for /state and gets back the files it loaded, the lists, the log and the labels."""
    from api import app as app_module
    from data import activity_log, labels

    monkeypatch.setattr(activity_log.load, "__defaults__", (tmp_path / "log.json",))
    monkeypatch.setattr(activity_log.replace_all, "__defaults__", (tmp_path / "log.json",))
    monkeypatch.setattr(labels.load, "__defaults__", (tmp_path / "labels.json",))
    monkeypatch.setattr(labels.save, "__defaults__", (tmp_path / "labels.json",))
    app_module._loaded.update({"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "result": None, "source": None})
    client = TestClient(app)
    assert client.get("/state").json()["loaded"] is False

    files = [("files", (p.name, p.read_bytes(), "text/csv")) for p in sorted(SAMPLE.glob("p2_*.csv"))]
    assert client.post("/analyze", files=files, data={"model": "false"}).status_code == 200
    client.post("/rank", json={"listSize": 7})
    client.put("/activities", json=[{"id": "a1", "constituent_id": "C106405", "date": "2026-12-11", "step": "Thanked", "channel": "mailed", "result": None, "notes": "card"}])
    saved = client.put("/labels", json={"all": ["Board contact", " call  after 5pm "], "byDonor": {"C106405": ["Board contact", "Unknown label"]}}).json()
    assert saved == {"all": ["Board contact", "call after 5pm"], "byDonor": {"C106405": ["Board contact"]}}

    after = client.get("/state").json()
    assert after["loaded"] is True and after["source"] == "files"
    assert len(after["data"]["donors"]) == 906 and len(after["data"]["gifts"]) == 3021
    assert len(after["result"]["lists"]["thisWeek"]) == 7  # the latest ranking, not the first one
    assert after["activities"][0]["step"] == "Thanked"
    assert after["labels"] == saved
    assert client.put("/labels", json={"all": ["x" * 40], "byDonor": {}}).status_code == 400
    assert client.get("/labels").json() == saved  # a bad save replaces nothing
    # One unusable donor ID is left out rather than stopping the whole save (the hardening rule).
    assert "C\x01" not in client.put("/labels", json={"all": ["ok"], "byDonor": {"C\x01": ["ok"]}}).json()["byDonor"]


def test_missing_files_are_called_out(data):
    """A missing gift or donor file must never produce a list that looks complete."""
    from data.files import check_files

    full = check_files(data)
    assert full["ok"] and full["missingRequired"] == [] and full["cautions"] == []
    assert full["summary"] == "Donors 906 · Gifts 3,021 · Contact log 675 · Capacity file 906"

    def only(*names):
        return read_files([(n, (SAMPLE / n).read_bytes()) for n in names])

    no_gifts = check_files(only("p2_constituents.csv", "p2_contact_log.csv"))
    assert no_gifts["ok"] is False and no_gifts["missingRequired"] == ["Gifts"] and "Gifts MISSING" in no_gifts["summary"]
    # A gift file alone still lists its donors, by ID (no name is known), so nothing is missing.
    gifts_only = only("p2_gifts.csv")
    assert check_files(gifts_only)["missingRequired"] == [] and gifts_only.donors
    assert {d["display_name"] for d in gifts_only.donors} == {""}
    no_contacts = check_files(only("p2_constituents.csv", "p2_gifts.csv"))
    # A one-file export has no contact log, so a missing one is normal now: no caution (the board's own activity
    # log is the contact history).
    assert no_contacts["ok"] is True and "contact log" not in " ".join(no_contacts["cautions"]).lower()
    # The engine still answers, with nobody ranked and the check saying why.
    out = analyze(only("p2_constituents.csv", "p2_contact_log.csv"), with_model=False)
    assert out["fileCheck"]["ok"] is False and out["lists"]["thisWeek"] == [] and out["lists"]["all"] == [] and out["everyone"] == []
    assert out["warnings"][0] == "Nobody is ranked yet: the gifts file is missing."


def test_fixes_from_the_algorithm_audit():
    """Each of these was a real fault found by an independent check of the formula."""
    def data_from(donors: str, gifts: str, contacts: str = "date,constituent_id,staff_role,contact_type,outcome\n"):
        return read_files([("d.csv", donors.encode()), ("g.csv", gifts.encode()), ("c.csv", contacts.encode())])

    head_d = "constituent_id,display_name,constituent_type,has_email,has_phone,do_not_solicit,monthly_status,monthly_amount,volunteer_hours_last_12_mo\n"
    head_g = "gift_id,constituent_id,gift_date,amount,payment_method,gift_type,acknowledged\n"
    donors = head_d + "A1,One,Individual,yes,yes,no,,,-5\nA2,Two,Individual,yes,yes,no,,,\nA3,Three,Individual,yes,yes,no,,,\n"
    gifts = (head_g + "G1,A1,2026-10-05,40,Check,One-time,yes\nG2,A1,2026-12-10,900,Check,One-time,\n"
             "G3,A2,2024-02-29,300,Check,One-time,yes\nG4,A2,2026-02-10,400,Check,One-time,yes\n"
             "G5,A3,2024-03-01,250,Check,One-time,yes\n")
    data = data_from(donors, gifts)
    rows = {r["constituent_id"]: r for r in build_call_lists(data, PIN)["all"]}

    # A new donor's reason pairs the first gift's amount with the first gift's date, and carries no ask.
    assert rows["A1"]["reason"].startswith("First gift: $40 on Oct 5, 2026.") and rows["A1"]["suggestedAsk"] is None
    # "Their first year" only when it was; otherwise say they skipped a year.
    assert "but not the year before" in rows["A2"]["reason"] and "first year" not in rows["A2"]["reason"]
    # A donor who last gave more than two fiscal years ago is still a possible donor.
    assert rows["A3"]["situation"] == "lapsed_longer" and "nothing in the last two fiscal years" in rows["A3"]["reason"]
    # Negative volunteer hours are a typing mistake, never a score below zero.
    assert data.donors[0]["volunteer_hours_last_12_mo"] is None
    for r in rows.values():
        for cat in r["categories"].values():
            assert all(i["score"] is None or 0 <= i["score"] <= 100 for i in cat["items"])
    # A blank "acknowledged" is unknown, and unknown is never "not thanked".
    assert build_call_lists(data, PIN)["thankFirst"] == []

    # A gift file with no "acknowledged" column says so, and does not flood Thank first.
    no_ack = data_from(donors, gifts.replace(",acknowledged", "").replace(",yes\n", "\n").replace(",\n", "\n"))
    assert build_call_lists(no_ack, PIN)["thankFirst"] == [] and any("acknowledged" in w for w in no_ack.warnings)

    # The same gift file dropped twice counts every gift once.
    twice = read_files([("d.csv", donors.encode()), ("g.csv", gifts.encode()), ("g-again.csv", gifts.encode())])
    assert len(twice.gifts) == 5 and any("more than once" in w for w in twice.warnings)

    # One known capacity sign cannot swing Size: a missing capacity file neither lifts a donor nor sinks them.
    for r in rows.values():
        capacity = r["categories"]["capacity"]
        assert capacity["coverage"] <= 0.2 and abs(r["size"] - r["categories"]["pastGiving"]["score"]) <= 12


def test_size_is_scored_in_dollars(data):
    """Gift size is a dollar scale, so a very large giver scores above a large one; place among donors flattened that."""
    from logic.two_value import amount_score

    assert amount_score(None) == 0 and amount_score(25) == 0 and amount_score(50_000) == 100 and amount_score(900_000) == 100
    assert [amount_score(v) for v in (100, 1_000, 10_000)] == [18, 49, 79]
    assert amount_score(2_000) - amount_score(1_000) == pytest.approx(amount_score(20_000) - amount_score(10_000), abs=1)  # a doubling is a doubling

    ranked = build_call_lists(data, PIN)["all"]
    usual = lambda r: next(i["score"] for i in r["categories"]["pastGiving"]["items"] if i["label"] == "Given in a usual year")  # noqa: E731
    by_dollars = sorted(ranked, key=lambda r: r["yearlyValue"])
    assert all(usual(a) <= usual(b) + 1 for a, b in zip(by_dollars, by_dollars[1:]))  # more dollars never scores lower
    biggest = by_dollars[-1]
    assert usual(biggest) > 90 and all(usual(r) < usual(biggest) - 15 for r in ranked if r["yearlyValue"] < biggest["yearlyValue"] / 10)
    # The default order is chance to give x gift size: the biggest giver on the list is near the top, not buried.
    assert biggest["rank"] <= 25
    for r in ranked:
        assert 0 <= r["size"] <= 100 and r["priority"] == pytest.approx(r["likelihood"] * r["size"] / 100, abs=0.051)


def test_every_listed_donor_carries_plain_facts(data):
    """Facts come only from the loaded files, are plain text, and never include a name, address or contact detail."""
    for r in build_call_lists(data, PIN)["all"]:
        facts = r["facts"]
        labels = [f["label"] for f in facts]
        assert len(facts) >= 8 and len(labels) == len(set(labels))
        assert {"Gifts on record", "Last gift", "Can be reached by"} <= set(labels)
        for f in facts:
            assert isinstance(f["value"], str) and f["value"]
            assert "@" not in f["value"] and r["display_name"] not in f["value"]
            assert (r.get("phone") or "no-phone") not in f["value"]


def test_one_capacity_sign_does_not_show_a_full_bar(data):
    """One yes-or-no sign out of five reads 60 or 40, never 100 or 0, and the label says how much is known."""
    seen = 0
    for r in build_call_lists(data, PIN)["all"]:
        cap = r["categories"]["capacity"]
        if cap["score"] is None or cap["coverage"] >= 1:
            continue
        seen += 1
        assert "signs known" in cap["label"]
        assert abs(cap["score"] - 50) <= 50 * cap["coverage"] + 0.5
        if cap["coverage"] <= 0.2:
            assert cap["score"] in (40, 60)
    assert seen > 0


# The old Excel format (.xls) is what Raiser's Edge exports. The back end cannot open it (openpyxl reads only
# .xlsx and .xlsm), so the screen reads it in the browser and sends one CSV per sheet, named
# "<file> (<sheet>)" (src/lib/data/engine.ts, filesForEngine). The payload below is exactly what the screen
# sends for docs/flex-video/test-files/drag-in/Donor system export (old Excel format).xls; a browser test
# (src/lib/data/old-excel.test.ts) checks it still matches.
DRAG_IN = ROOT / "docs" / "flex-video" / "test-files" / "drag-in"
OLD_EXCEL_PAYLOAD = Path(__file__).resolve().parent / "fixtures" / "old-excel-payload.json"


def _ranked(result: dict) -> list[tuple]:
    return [(r["constituent_id"], r["priority"], r["likelihood"], r["size"]) for r in result["lists"]["all"]]


def test_old_excel_sent_as_sheets_ranks_like_the_xlsx():
    client = TestClient(app)
    payload = json.loads(OLD_EXCEL_PAYLOAD.read_text(encoding="utf-8"))
    sheets = [("files", (f["name"], f["text"].encode("utf-8"), "text/csv")) for f in payload]
    old = client.post("/analyze", files=sheets, data={"model": "false"})
    assert old.status_code == 200
    old = old.json()
    name = "Donor system export (old Excel format).xls"
    assert [f["fileName"] for f in old["files"]] == [f"{name} ({s})" for s in ("Constituents", "Gifts", "Actions")]
    assert [f["kind"] for f in old["files"]] == ["donors", "gifts", "contacts"]
    assert old["fileCheck"]["ok"] and old["fileCheck"]["missingRequired"] == []

    xlsx = (DRAG_IN / "Donor system export.xlsx").read_bytes()
    new = client.post("/analyze", files=[("files", ("Donor system export.xlsx", xlsx, "application/octet-stream"))], data={"model": "false"}).json()
    assert old["fileCheck"]["summary"] == new["fileCheck"]["summary"]
    assert old["latestGiftDate"] == new["latestGiftDate"]
    assert len(_ranked(old)) > 0
    assert _ranked(old) == _ranked(new)
    assert [r["constituent_id"] for r in old["lists"]["thisWeek"]] == [r["constituent_id"] for r in new["lists"]["thisWeek"]]


def test_a_file_that_is_not_a_spreadsheet_gets_a_plain_message():
    client = TestClient(app)
    for name, content in (("notes.pdf", b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n"), ("photo.jpg", bytes([0xFF, 0xD8, 0xFF, 0xE0, 0, 16]) + b"JFIF\0")):
        response = client.post("/analyze", files=[("files", (name, content, "application/octet-stream"))], data={"model": "false"})
        assert response.status_code == 200
        body = response.json()
        assert f'"{name}" was not recognised, so it was not used.' in body["warnings"]
        assert body["fileCheck"]["ok"] is False and body["lists"]["all"] == []
    broken = client.post("/analyze", files=[("files", ("broken.xlsx", b"not a workbook", "application/octet-stream"))], data={"model": "false"})
    assert '"broken.xlsx" could not be opened. Save it as CSV or .xlsx and try again.' in broken.json()["warnings"]
