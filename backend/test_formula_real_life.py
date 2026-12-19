"""The ranking and the API on invented one-file exports, the way a real Raiser's Edge export will arrive.

Every name, ID, phone number and amount here is invented.
"""

import csv
import io
import json

import pytest
from fastapi.testclient import TestClient

from api import app as app_module
from api.app import app
from data import column_map, exports
from data.activity_log import with_gifts_since
from data.columns import find_header, looks_like_data
from data.files import read_files
from logic.engine import analyze, for_screen
from logic.formula import build_call_lists, today_iso
from logic.models import money_gifts

AS_OF = "2026-12-11"
RE_HEADINGS = ["Constituent ID", "Name", "Constituent Type", "Phone Number", "Gift ID", "Gift Date", "Gift Amount",
               "Gift Type", "Gift Acknowledgement Status"]


def _csv(header: list[str], rows: list[list]) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(header)
    writer.writerows(rows)
    return out.getvalue().encode("utf-8")


def _export(extra: list[list] | None = None) -> bytes:
    """About 220 invented donors in one Raiser's-Edge-style file, one row per gift, history from 2023.
    - 150 established donors (A...), who gave every December from 2023 to 2025, half of them again in 2026 summer;
    - 60 donors (N...) whose first gift came in 2025, in the year before the look-back date;
    - 5 donors (Z...) whose first gift came after the look-back date (2026-03).
    """
    rows, n = [], 0

    def gift(cid, name, when, amount, gtype="Cash", ack="Acknowledged", kind="Individual"):
        nonlocal n
        n += 1
        rows.append([cid, name, kind, f"(936) 555-01{n % 100:02d}", f"G{n}", when, f"${amount:,.2f}", gtype, ack])

    for i in range(150):
        cid = f"A{1000 + i}"
        for year in (2023, 2024, 2025):
            gift(cid, f"Invented Person {i}", f"12/{5 + i % 20}/{year}", 100 + i)
        if i % 2:
            gift(cid, f"Invented Person {i}", f"6/{1 + i % 25}/2026", 100 + i)
    for i in range(60):
        cid = f"N{2000 + i}"
        gift(cid, f"Newer Person {i}", f"{1 + i % 11}/10/2025", 50)
        if i % 3 == 0:
            gift(cid, f"Newer Person {i}", "8/15/2026", 60)
    for i in range(5):
        gift(f"Z{3000 + i}", f"Brand New {i}", "3/10/2026", 75)
    for row in extra or []:
        gift(*row)
    return _csv(RE_HEADINGS, rows)


@pytest.fixture(scope="module")
def data():
    return read_files([("re-export.csv", _export())], today=AS_OF)


# ---------------------------------------------------------------- the chance figure (reviewer findings 6 and 8)


def test_chance_needs_one_year_of_history_and_says_how_much(data):
    lists = build_call_lists(data, {"asOf": AS_OF})
    status = lists["chanceStatus"]
    assert status["available"] is True and status["historyYears"] == pytest.approx(2.0, abs=0.1)
    shown = [r for r in lists["all"] if r["chance"]]
    assert shown
    for r in shown:
        assert "12 months after Dec 11, 2025" in r["chance"]["text"]
        assert "It rests on 2 years of gifts before that date." in r["chance"]["text"]
    # Under one full year of gifts before the look-back date: no figure, and a plain reason.
    short = read_files([("re-export.csv", _csv(RE_HEADINGS, [
        ["S1", "Short History", "Individual", "", "G1", "3/1/2025", "$50.00", "Cash", "Acknowledged"],
        ["S1", "Short History", "Individual", "", "G2", "3/1/2026", "$50.00", "Cash", "Acknowledged"]]))], today=AS_OF)
    lists = build_call_lists(short, {"asOf": AS_OF})
    assert lists["chanceStatus"]["available"] is False and "one full year" in lists["chanceStatus"]["why"]


def test_a_donor_who_had_not_given_on_the_look_back_date_is_compared_with_new_donors(data):
    rows = {r["constituent_id"]: r for r in build_call_lists(data, {"asOf": AS_OF})["all"]}
    brand_new = [rows[c] for c in rows if c.startswith("Z")]
    assert brand_new
    for r in brand_new:
        chance = r["chance"]
        assert chance is not None and chance["group"] == "new"
        assert "had given at least once before" not in chance["text"]
        assert "first gift within the 12 months before" in chance["basis"]
        assert chance["similarCount"] == 60  # the N donors: in their first year on Dec 11, 2025
    # Established donors are never put in the new-donor group.
    assert all(rows[c]["chance"]["group"] == "similar" for c in rows if c.startswith("A") and rows[c]["chance"])


def test_no_new_donor_figure_when_that_group_is_too_small():
    small = read_files([("re-export.csv", _export())], today=AS_OF)
    small.gifts = [g for g in small.gifts if not g["constituent_id"].startswith("N")]  # no first-year donors then
    rows = {r["constituent_id"]: r for r in build_call_lists(small, {"asOf": AS_OF})["all"]}
    assert all(rows[c]["chance"] is None for c in rows if c.startswith("Z"))


# ---------------------------------------------------------------- Thank first (reviewer finding 5)


def test_thank_first_lists_recent_gifts_newest_first_and_counts_the_older_ones():
    extra = [
        ["T1", "Thank Recent", "12/1/2026", 500, "Cash", "Not Acknowledged"],
        ["T2", "Thank Older", "11/1/2026", 400, "Cash", "Not Acknowledged"],
        ["T3", "Thank Years Ago", "12/1/2019", 300, "Cash", "Not Acknowledged"],
        ["T4", "Thank Pledge", "12/2/2026", 5000, "Pledge", "Not Acknowledged"],
        ["T5", "Thank In Kind", "12/3/2026", 1000, "Gift-in-Kind", "Not Acknowledged"],
        ["T6", "Thank Food Drive", "12/4/2026", 0, "In-kind food drive", "Not Acknowledged"],
    ]
    data = read_files([("re-export.csv", _export(extra))], today=AS_OF)
    lists = build_call_lists(data, {"asOf": AS_OF})
    listed = [t["constituent_id"] for t in lists["thankFirst"]]
    assert listed == ["T6", "T5", "T1", "T2"]  # newest first; the pledge and the 2019 gift are not listed
    assert lists["thankFirstOlderCount"] == 1
    assert any("older than 90 days are still marked not thanked" in w for w in lists["warnings"])
    by_id = {t["constituent_id"]: t for t in lists["thankFirst"]}
    assert by_id["T5"]["reason"].startswith("In-kind gift worth $1,000 on Dec 3, 2026")
    assert by_id["T6"]["reason"].startswith("Food drive on Dec 4, 2026")
    # The window is a setting.
    wider = build_call_lists(data, {"asOf": AS_OF, "thankWithinDays": 3650})
    assert "T3" in [t["constituent_id"] for t in wider["thankFirst"]] and wider["thankFirstOlderCount"] == 0


# ---------------------------------------------------------------- money received (step 4)


def test_pledges_write_offs_and_refunds_are_never_money_received():
    gifts = [
        {"constituent_id": "M1", "gift_id": "1", "gift_date": "2026-01-01", "amount": 100.0, "kind": "one_time"},
        {"constituent_id": "M1", "gift_id": "2", "gift_date": "2026-02-01", "amount": 80.0, "kind": "one_time"},
        {"constituent_id": "M1", "gift_id": "3", "gift_date": "2026-02-10", "amount": -80.0, "kind": "refund"},
        {"constituent_id": "M1", "gift_id": "4", "gift_date": "2026-03-01", "amount": 5000.0, "kind": "pledge"},
        {"constituent_id": "M1", "gift_id": "5", "gift_date": "2026-03-02", "amount": 900.0, "kind": "write_off"},
        {"constituent_id": "M1", "gift_id": "6", "gift_date": "2026-03-03", "amount": 40.0, "kind": "other", "counts_as_money": True},
        {"constituent_id": "M1", "gift_id": "7", "gift_date": "2026-03-04", "amount": 70.0, "kind": "in_kind"},
    ]
    kept = money_gifts(gifts)
    # The refund takes the $80 gift away in full (no gift event left for it); pledge, write-off and in-kind are out.
    assert [(g["gift_id"], g["amount"]) for g in kept] == [("1", 100.0), ("6", 40.0)]
    # The Donated column counts money only.
    since = with_gifts_since([{"constituent_id": "M1", "date": "2025-12-31"}], gifts)
    assert since[0]["givenSinceContact"] == 100.0 + 80.0 + 40.0


def test_a_refund_is_taken_off_the_formula_giving_and_is_not_a_gift():
    from logic.formula import gift_stats_by_donor

    gifts = [
        {"constituent_id": "R1", "gift_id": "1", "gift_date": "2025-12-01", "amount": 200.0, "kind": "one_time"},
        {"constituent_id": "R1", "gift_id": "2", "gift_date": "2026-08-01", "amount": 500.0, "kind": "one_time"},
        {"constituent_id": "R1", "gift_id": "3", "gift_date": "2026-08-20", "amount": -500.0, "kind": "refund"},
        {"constituent_id": "R1", "gift_id": "4", "gift_date": "2026-09-01", "amount": 9000.0, "kind": "pledge"},
    ]
    s = gift_stats_by_donor(gifts, AS_OF)["R1"]
    assert s["cashByFy"][2027] == 0 and s["refunded"] == 500.0  # netted: nothing given this fiscal year
    assert s["cashGiftCount"] == 2 and 9000.0 not in s["moneyGifts"]  # the refund is no gift; the pledge is no money


# ---------------------------------------------------------------- the heading row (reviewer finding 2)


def test_a_data_row_is_never_taken_for_the_headings():
    header = ["Ref", "Who", "Kind", "Tel", "Txn", "When it happened", "How much", "Ack"]
    data_row = ["X5010", "Invented Widgets LLC", "Organization", "(307) 555-0120", "G1", "6/4/2026", "$5,000.00", "Acknowledged"]
    assert not looks_like_data(header) and looks_like_data(data_row)
    assert find_header([header, data_row, data_row]) == 0
    # A title row above the headings is skipped (it is narrower than the table).
    assert find_header([["Invented Food Bank gift report"], header, data_row]) == 1
    # Recognised headings still win over a title row.
    assert find_header([["Run 12/14/2026"], RE_HEADINGS, ["C1", "A B"]]) == 1


# ---------------------------------------------------------------- the API


def _post(client, name: str, content: bytes, settings: dict | None = None):
    return client.post("/analyze", files=[("files", (name, content, "text/csv"))],
                       data={"settings": json.dumps(settings or {"asOf": AS_OF}), "model": "false"})


def test_unknown_headings_ask_once_and_the_saved_answer_is_used_next_month():
    client = TestClient(app)
    header = ["Ref", "Who", "Kind", "Tel", "Txn", "When it happened", "How much"]

    def month(seed: int) -> bytes:
        return _csv(header, [[f"Q{seed}{i}", f"Invented Donor {i}", "Individual", "(936) 555-0100", f"T{seed}{i}",
                              f"12/{1 + i % 20}/{2024 + i % 2}", f"${100 + i}.00"] for i in range(30)])

    asked = _post(client, "december.csv", month(1)).json()
    question = asked["needsColumns"][0]
    assert question["headings"] == header  # the real headings, not a row of donor details
    assert {"constituent_id", "gift_date", "amount"} <= set(question["missing"]) | set(question["guesses"])
    assert asked["fileCheck"]["ok"] is False and asked["lists"]["all"] == []

    bad = client.put("/column-map", json={"signature": question["signature"], "mapping": {"amount": "Not a heading"}})
    assert bad.status_code == 400 and "no column" in bad.json()["detail"]
    saved = client.put("/column-map", json={"signature": question["signature"],
                                            # As the screen's dialog sends it: the three required columns, plus the
                                            # donor's name (without any donor detail, a gift file gives no donors).
                                            "mapping": {"constituent_id": "Ref", "gift_date": "When it happened",
                                                        "amount": "How much", "display_name": "Who"}})
    assert saved.status_code == 200 and question["signature"] in client.get("/column-map").json()["columnMaps"]

    again = _post(client, "december.csv", month(1)).json()
    assert again["needsColumns"] == [] and again["fileCheck"]["ok"] is True and len(again["data"]["gifts"]) == 30
    # Next month's export: other rows, the same headings, and no question.
    later = _post(client, "january.csv", month(2)).json()
    assert later["needsColumns"] == [] and later["fileCheck"]["ok"] is True
    assert {d["constituent_id"] for d in later["data"]["donors"]} == {f"Q2{i}" for i in range(30)}


def test_a_failed_upload_does_not_replace_the_files_already_loaded():
    client = TestClient(app)
    good = _post(client, "re-export.csv", _export()).json()
    assert good["fileCheck"]["ok"] is True
    failed = _post(client, "notes.csv", b"Just,some,words\nwith,no,gifts\n").json()
    assert failed["fileCheck"]["ok"] is False and failed["keptEarlierFiles"] is True
    assert any("still in use" in w for w in failed["warnings"])
    ranked = client.post("/rank", json={"asOf": AS_OF}).json()
    assert len(ranked["lists"]["all"]) == len(good["lists"]["all"])
    assert len(client.get("/state").json()["data"]["donors"]) == len(good["data"]["donors"])


def test_a_call_logged_on_the_board_takes_the_donor_off_to_contact():
    client = TestClient(app)
    first = _post(client, "re-export.csv", _export(), {"asOf": AS_OF, "listSize": 5}).json()
    top = first["lists"]["thisWeek"][0]["constituent_id"]
    logged = client.post("/activities", json={"constituent_id": top, "date": AS_OF, "step": "Contacted",
                                              "channel": "called", "result": "spoke"})
    assert logged.status_code == 200
    # /state already reflects it, before any re-rank.
    state = client.get("/state").json()
    assert top not in [r["constituent_id"] for r in state["result"]["lists"]["thisWeek"]]
    after = client.post("/rank", json={"asOf": AS_OF, "listSize": 5}).json()
    assert top not in [r["constituent_id"] for r in after["lists"]["thisWeek"]]
    assert after["lists"]["leftOut"]["contactedRecently"] == first["lists"]["leftOut"]["contactedRecently"] + 1
    quiet = next(r for r in after["everyoneElse"] if r["constituent_id"] == top)
    assert quiet["lastContactDate"] == AS_OF and quiet["quietUntil"] > AS_OF
    # A try that did not reach them starts only the short quiet period.
    client.put("/activities", json=[{"id": "a1", "constituent_id": top, "date": "2026-12-01", "step": "Contacted",
                                     "channel": "called", "result": "no_answer"}])
    short = client.post("/rank", json={"asOf": AS_OF, "listSize": 5}).json()
    assert top in [r["constituent_id"] for r in short["lists"]["all"]]
    # Clearing the log puts them back.
    client.delete("/activities")
    assert client.post("/rank", json={"asOf": AS_OF, "listSize": 5}).json()["lists"]["thisWeek"][0]["constituent_id"] == top


def test_the_model_learns_from_the_board_log(monkeypatch):
    seen = {}

    def fake_train(data, as_of, contacts=None):
        seen["contacts"] = contacts
        return {"byDonor": {}, "report": {"available": False, "why": "test"}}

    monkeypatch.setattr(app_module, "train", fake_train)
    client = TestClient(app)
    client.post("/activities", json={"constituent_id": "A1001", "date": "2026-12-01", "step": "Contacted",
                                     "channel": "called", "result": "spoke"})
    client.post("/analyze", files=[("files", ("re-export.csv", _export(), "text/csv"))],
                data={"settings": json.dumps({"asOf": AS_OF}), "model": "true"})
    board = [c for c in seen["contacts"] if c.get("source") == "board"]
    assert board == [{**board[0], "constituent_id": "A1001", "date": "2026-12-01", "kind": "call", "reached": True}]


def test_answers_are_short_and_the_detail_comes_per_donor():
    client = TestClient(app)
    body = _post(client, "re-export.csv", _export()).json()
    assert "data" in body and "everyone" not in body
    row = body["lists"]["all"][0]
    assert row["detailOmitted"] is True and "facts" not in row and "factors" not in row and "categories" not in row
    # The screen never shows the category scores on a short row, and the next step's reason and the talking
    # points come with the opened card: a short row keeps only what the card face shows.
    assert "categoryScores" not in row and "talkingPoints" not in row and set(row["nextStepDetail"]) == {"action", "text"}
    # The card face prints the figure in words with its window, so those travel on the short row too.
    assert set(row["chance"]) == {"percent", "lowPercent", "highPercent", "similarCount", "inWords", "window", "basis", "group"}
    assert row["chance"]["window"] == "the following 12 months"
    week = body["lists"]["thisWeek"][0]
    assert "facts" in week and "items" in week["categories"]["givingHabit"]  # the first cards on screen come whole
    ranked = client.post("/rank", json={"asOf": AS_OF}).json()
    assert "data" not in ranked
    detail = client.get(f"/donor/{row['constituent_id']}").json()
    assert detail["row"]["facts"] and "text" in detail["row"]["chance"] and "items" in detail["row"]["categories"]["timing"]
    assert detail["row"]["nextStepDetail"]["why"] and "talkingPoints" in detail["row"]
    assert client.get("/donor/NOBODY").status_code == 404


def test_for_screen_keeps_everyone_as_all_plus_the_rest(data):
    full = analyze(data, {"asOf": AS_OF}, with_model=False)
    sent = for_screen(full, with_data=False)
    ids = lambda rows: [r["constituent_id"] for r in rows]  # noqa: E731
    assert sorted(ids(sent["lists"]["all"]) + ids(sent["everyoneElse"])) == sorted(ids(full["everyone"]))


def test_today_is_the_computers_date(data):
    assert build_call_lists(data)["asOf"] == today_iso()
    assert build_call_lists(data, {"asOf": "today"})["asOfIsToday"] is True


def test_export_column_names_the_12_month_window(data):
    lists = build_call_lists(data, {"asOf": AS_OF})
    header = exports.file_for_claude(lists, data.donors)["content"].decode("utf-8").splitlines()[0]
    assert "chance_of_giving_within_12_months_pct" in header and "june" not in header


def test_column_map_store_is_the_test_copy(tmp_path):
    # conftest points the store at each test's own folder, so a test never touches the real saved answers.
    assert column_map.load() == {}
    assert str(column_map.load.__defaults__[0]).startswith(str(tmp_path))
