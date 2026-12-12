"""Tests for the Python engine, run on the invented sample files."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from mcfb_engine.api import app
from mcfb_engine.engine import analyze
from mcfb_engine.formula import build_call_lists, tracking_counts
from mcfb_engine.io import read_files, read_folder

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = ROOT / "public" / "sample"


@pytest.fixture(scope="module")
def data():
    return read_folder(SAMPLE)


@pytest.fixture(scope="module")
def result(data):
    return analyze(data)


def test_reads_the_sample(data):
    assert (len(data.donors), len(data.gifts), len(data.contacts), len(data.capacity)) == (906, 3021, 675, 906)
    assert data.warnings == []
    assert sum(d["do_not_solicit"] for d in data.donors) == 33
    assert "zip" not in data.donors[0]
    assert "zip" in next(f for f in data.files if f["kind"] == "donors")["droppedColumns"]


def test_same_lists_as_the_browser_logic(data):
    """The Python formula and the TypeScript formula must agree on every scored donor."""
    expected = json.loads((ROOT / "engine" / "tests" / "fixtures" / "lists_from_typescript.json").read_text(encoding="utf-8"))
    lists = build_call_lists(data)
    assert lists["asOf"] == expected["asOf"]
    assert lists["leftOut"] == expected["leftOut"]
    assert [r["constituent_id"] for r in lists["thisWeek"]] == expected["thisWeek"]
    assert [r["constituent_id"] for r in lists["forDirector"]] == expected["forDirector"]
    assert [[t["constituent_id"], t["gift_id"], t["daysWaiting"], t["reason"], t["nextStep"]] for t in lists["thankFirst"]] == expected["thankFirst"]
    assert len(lists["all"]) == len(expected["all"])
    for mine, theirs in zip(lists["all"], expected["all"]):
        got = {
            "id": mine["constituent_id"], "rank": mine["rank"], "priority": mine["priority"], "yearlyValue": mine["yearlyValue"],
            "size": mine["sizeAmongSimilar"], "situation": mine["situation"], "capacityBoost": round(mine["capacityBoost"], 4),
            "connectionBoost": round(mine["connectionBoost"], 4),
            "chance": [mine["chance"]["percent"], mine["chance"]["similarCount"], mine["chance"]["basis"]] if mine["chance"] else None,
            "expectedValue": mine["expectedValue"], "reason": mine["reason"], "nextStep": mine["nextStep"],
            "checkStatus": mine["checkStatus"],
            "ask": [mine["suggestedAsk"]["low"], mine["suggestedAsk"]["high"], mine["suggestedAsk"]["basis"]] if mine["suggestedAsk"] else None,
            "yearsInARow": mine["yearsInARow"],
        }
        assert got == theirs, mine["constituent_id"]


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
    # The model has to beat the simple rule it is compared against, or it is not worth showing.
    assert back["top20WhoGave"] > back["top20ByMostRecentGiftWhoGave"]
    assert back["top20WhoGave"] / 20 > back["shareWhoGavePct"] / 100
    with_model = [r for r in result["lists"]["all"] if r["model"]]
    assert len(with_model) > 300
    for r in with_model:
        m = r["model"]
        assert 0 <= m["chance60Pct"] <= 100
        assert m["giftLow"] <= m["giftLikely"] <= m["giftHigh"]
        assert m["stillActivePct"] is None or 0 <= m["stillActivePct"] <= 100


def test_model_is_repeatable(data):
    a, b = analyze(data), analyze(data)
    assert [r["model"] for r in a["lists"]["all"]] == [r["model"] for r in b["lists"]["all"]]


def test_too_little_history_says_so_plainly(data):
    recent = [g for g in data.gifts if g["gift_date"] >= "2026-09-01"]
    small = read_files([])
    small.donors, small.gifts, small.contacts = data.donors, recent, data.contacts
    out = analyze(small)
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
    response = client.post("/analyze", files=files, data={"settings": json.dumps({"listSize": 10}), "model": "false"})
    assert response.status_code == 200
    body = response.json()
    assert len(body["lists"]["thisWeek"]) == 10
    assert body["modelReport"]["available"] is False
    # A bad request gets a plain message, never file contents or a stack trace.
    bad = client.post("/analyze", files=files[:1], data={"settings": "{not json"})
    assert bad.status_code == 400 and bad.json() == {"detail": "Settings could not be read."}
    # Only the tool's own page may call it from a browser.
    cors = client.get("/health", headers={"Origin": "https://example.com"})
    assert "access-control-allow-origin" not in cors.headers
    ok = client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3000"
