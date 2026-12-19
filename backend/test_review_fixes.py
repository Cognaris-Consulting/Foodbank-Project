"""The eight defects a reviewer reproduced end to end, one test (or more) each. Every donor, gift and date is invented."""

import io
import json
from datetime import datetime

from data import activity_log
from data.files import read_files
from logic import outreach
from logic.engine import CHOOSE_COLUMNS
from logic.two_value import _place_words
from test_features import client, detail_of, export, load, rank, row_of  # noqa: F401  (client is a fixture)

TODAY = "2026-12-15"


def post(client, name: str, content: bytes) -> dict:  # noqa: F811
    response = client.post("/analyze", files=[("files", (name, content, "text/csv"))],
                           data={"settings": json.dumps({"asOf": "2026-12-11"}), "model": "false"})
    assert response.status_code == 200, response.text
    return response.json()


# Odd headings nobody recognises: a ZIP column that looks like an Excel day number, a date, an amount, and the
# donor's details under names the tool has never seen.
ODD = ("Ref,Zip,When received,How much,Giver name,Reach by,Write to,Contact wishes,Thanked?,Paid by,Sort\n"
       "Q-1,77001,1/5/2026,$25.00,Pat Example,(713) 555-0101,pat@example.org,,Yes,Check,Individual\n"
       "Q-2,77002,2/9/2026,$100.00,Sam Sample,(713) 555-0102,sam@example.org,Do Not Solicit,No,Credit Card,Individual\n"
       "Q-3,77003,3/1/2025,$40.00,Lee Invented,(713) 555-0103,lee@example.org,,Yes,Cash,Foundation\n").encode()


# ------------------------------------------------------------ 1. new gifts: see test_features.py
# test_two_imports_a_day_apart_show_only_the_second_days_gifts covers it: a thanked gift is not counted for the CEO,
# a gift first seen earlier is "an earlier gift still to thank", and "No new gifts since ..." when nothing is new.


# ------------------------------------------------------------ 2. a ZIP code is never a date; asking again


def test_a_zip_column_is_never_guessed_as_the_gift_date(client):
    body = post(client, "odd.csv", ODD)
    [question] = body["needsColumns"]
    assert question["guesses"]["gift_date"] == "When received" and question["guesses"]["amount"] == "How much"
    assert "Zip" not in question["guesses"].values()


def test_a_zip_code_in_a_csv_is_never_read_as_a_date():
    data = read_files([("g.csv", b"Constituent ID,Gift Date,Gift Amount\nZ1,77001,10\nZ1,1/5/2026,20\n")], today=TODAY)
    assert [g["amount"] for g in data.gifts] == [20]


def test_a_workbook_number_is_a_date_only_under_a_date_heading():
    from openpyxl import Workbook

    book = Workbook()
    sheet = book.active
    sheet.append(["Constituent ID", "Gift Date", "Gift Amount", "Received"])
    sheet.append(["E1", 45000, 10, 77001])
    out = io.BytesIO()
    book.save(out)
    data = read_files([("export.xlsx", out.getvalue())], today=TODAY)
    assert [g["gift_date"] for g in data.gifts] == ["2023-03-15"]


def test_a_saved_choice_that_gives_no_gifts_asks_again_and_can_be_forgotten(client):
    [question] = post(client, "odd.csv", ODD)["needsColumns"]
    wrong = {"constituent_id": "Ref", "gift_date": "Zip", "amount": "How much"}
    assert client.put("/column-map", json={"signature": question["signature"], "mapping": wrong}).status_code == 200
    again = post(client, "odd.csv", ODD)
    assert again["fileCheck"]["ok"] is False and len(again["needsColumns"]) == 1
    assert any("gave no gifts, so the tool is asking again" in w for w in again["warnings"])

    # "Choose the columns again": forget one export's choices, or all of them.
    assert client.delete("/column-map", params={"signature": "not-a-saved-one"}).json()["forgotten"] == 0
    assert client.delete("/column-map", params={"signature": question["signature"]}).json() == {"columnMaps": {}, "forgotten": 1}
    client.put("/column-map", json={"signature": question["signature"], "mapping": wrong})
    assert client.delete("/column-map").json() == {"columnMaps": {}, "forgotten": 1}
    assert client.get("/column-map").json() == {"columnMaps": {}}


# ------------------------------------------------------------ 3. the optional columns, and donors from IDs alone


def test_the_question_offers_the_optional_columns_with_guesses_from_their_values(client):
    [question] = post(client, "odd.csv", ODD)["needsColumns"]
    assert question["optional"] == ["display_name", "gift_type", "solicit_codes", "phone", "email", "gift_id", "acknowledged",
                                    "payment_method", "constituent_type"]
    guesses = question["guesses"]
    assert guesses["phone"] == "Reach by" and guesses["email"] == "Write to" and guesses["solicit_codes"] == "Contact wishes"
    assert guesses["acknowledged"] == "Thanked?" and guesses["payment_method"] == "Paid by"
    assert guesses["constituent_id"] == "Ref" and guesses["display_name"] == "Giver name"


def test_a_do_not_solicit_column_chosen_in_the_dialog_keeps_that_donor_off_the_lists(client):
    [question] = post(client, "odd.csv", ODD)["needsColumns"]
    mapping = {f: question["guesses"][f] for f in ("constituent_id", "gift_date", "amount", "display_name", "solicit_codes",
                                                   "phone", "email", "acknowledged", "payment_method")}
    assert client.put("/column-map", json={"signature": question["signature"], "mapping": mapping}).status_code == 200
    body = post(client, "odd.csv", ODD)
    assert body["fileCheck"]["ok"] is True and body["needsColumns"] == []
    listed = {r["constituent_id"] for r in body["lists"]["all"] + body["everyoneElse"]}
    assert "Q-2" not in listed and body["lists"]["leftOut"]["doNotSolicit"] == 1
    donors = {d["constituent_id"]: d for d in body["data"]["donors"]}
    assert donors["Q-1"]["phone"] == "(713) 555-0101" and donors["Q-1"]["email"] == "pat@example.org"


def test_a_yes_in_a_solicit_column_means_do_not_solicit():
    data = read_files([("g.csv", b"Constituent ID,Gift Date,Gift Amount,Solicit Codes\nY1,1/5/2026,10,Yes\nY2,1/5/2026,10,No\n")],
                      today=TODAY)
    assert {d["constituent_id"]: d["do_not_solicit"] for d in data.donors} == {"Y1": True, "Y2": False}
    assert data.unrecognised == {}


def test_a_gift_export_with_only_the_donor_id_still_lists_its_donors(client):
    body = post(client, "g.csv", b"Constituent ID,Gift Date,Gift Amount\nN1,1/5/2025,100\nN2,3/9/2025,50\n")
    assert body["fileCheck"]["ok"] is True
    assert {(d["constituent_id"], d["display_name"]) for d in body["data"]["donors"]} == {("N1", ""), ("N2", "")}
    assert {r["constituent_id"] for r in body["lists"]["all"]} == {"N1", "N2"}
    assert any("solicit-code column" in w for w in body["warnings"])


# ------------------------------------------------------------ 4. the warnings while asking about columns


def test_while_asking_about_columns_the_warnings_say_so_and_the_earlier_board_is_kept(client):
    first = post(client, "odd.csv", ODD)
    assert first["warnings"][0] == CHOOSE_COLUMNS and "keptEarlierFiles" in first
    said = " ".join(first["warnings"])
    assert "missing" not in said and "No donor file" not in said and "No gift file" not in said
    load(client, export())
    again = post(client, "odd.csv", ODD)
    assert again["keptEarlierFiles"] is True and again["warnings"][0] == CHOOSE_COLUMNS


# ------------------------------------------------------------ 5. short rows: see test_features.py
# test_next_step_end_to_end checks a list row has the next step's action and text and promiseDue, and that the
# talking points, the reason and the category scores come from GET /donor/{id}.


# ------------------------------------------------------------ 6. dates that do not exist


def test_an_impossible_date_is_refused(client):
    for field, value in (("date", "2027-02-30"), ("date", "2026-13-45"), ("follow_up_on", "2027-02-30")):
        activity = {"constituent_id": "X0002", "date": "2026-11-01", "step": "Responded", "channel": "called", "result": "promised"}
        response = client.post("/activities", json={**activity, field: value})
        assert response.status_code == 400 and response.json()["detail"] == "That date does not exist."
    assert activity_log.load() == []


# ------------------------------------------------------------ 7. a contact after a due promise


def test_a_contact_after_a_due_promise_changes_or_closes_it(client):
    load(client, export())
    client.post("/activities", json={"constituent_id": "X0002", "date": "2026-11-01", "step": "Responded", "channel": "called",
                                     "result": "promised", "follow_up_on": "2026-11-20"})
    top = rank(client, {"asOf": "2026-12-11"})["lists"]["thisWeek"][0]
    assert top["constituent_id"] == "X0002" and top["promiseDue"] is True
    assert top["nextStepDetail"]["text"] == "Call: follow up on their promise"

    # A call that did not reach them: still due, and the next step says so.
    client.post("/activities", json={"constituent_id": "X0002", "date": "2026-12-10", "step": "Contacted", "channel": "called",
                                     "result": "no_answer"})
    top = rank(client, {"asOf": "2026-12-11"})["lists"]["thisWeek"][0]
    assert top["constituent_id"] == "X0002" and top["promiseDue"] is True
    assert top["nextStepDetail"]["action"] == "wait" and top["nextStepDetail"]["text"].startswith("Call again from Dec 13, 2026")
    later = row_of(rank(client, {"asOf": "2026-12-14"}), "X0002")
    assert later["promiseDue"] is True and "one try since Nov 20, 2026, not reached" in later["nextStepDetail"]["text"]

    # A call that reached them closes it: off the top, the usual quiet period applies, and This week's export no
    # longer says to follow up on a promise.
    client.post("/activities", json={"constituent_id": "X0002", "date": "2026-12-11", "step": "Responded", "channel": "called",
                                     "result": "spoke"})
    body = rank(client, {"asOf": "2026-12-11"})
    blake = row_of(body, "X0002")
    assert blake is None or (blake["promiseDue"] is False and "promise" not in blake["nextStepDetail"]["text"])
    assert all(not r["promiseDue"] for r in body["lists"]["all"] + body["lists"]["thisWeek"])
    week = client.get("/export/this-week", params={"format": "csv"}).content.decode("utf-8")
    assert "follow up on their promise" not in week and "Said they would give" not in week


def test_only_a_board_contact_that_reached_them_after_the_follow_up_date_closes_a_promise():
    promise = {"constituent_id": "P1", "date": "2026-11-01", "promise": True, "follow_up_on": "2026-11-20", "source": "board",
               "contact_kind": "call", "reached": True, "kind": "call"}
    spoke = lambda day, source="board", reached=True: {"constituent_id": "P1", "date": day, "source": source,  # noqa: E731
                                                       "contact_kind": "call", "reached": reached, "kind": "call"}
    assert outreach.promises_by_donor([promise, spoke("2026-11-10")], {}, "2026-12-11")["P1"]["due"] is True  # before it was due
    assert "P1" not in outreach.promises_by_donor([promise, spoke("2026-11-25")], {}, "2026-12-11")
    assert "P1" in outreach.promises_by_donor([promise, spoke("2026-11-25", reached=False)], {}, "2026-12-11")
    assert "P1" in outreach.promises_by_donor([promise, spoke("2026-11-25", source="export")], {}, "2026-12-11")


# ------------------------------------------------------------ 8. "More than 100% of similar donors"


def test_the_place_among_similar_donors_is_always_true():
    assert _place_words(100) == "Among the highest of similar donors"
    assert _place_words(99.7) == "More than 99% of similar donors"
    assert _place_words(42) == "More than 42% of similar donors"
    assert _place_words(0) == "Among the lowest of similar donors"


def test_no_donor_is_ever_more_than_100_percent_of_similar_donors(client):
    body = load(client, export())
    for r in body["lists"]["all"] + body["everyoneElse"]:
        words = json.dumps(detail_of(client, r["constituent_id"])["categories"])
        assert "100% of similar" not in words


def test_real_excel_date_cell_still_reads():
    from openpyxl import Workbook

    book = Workbook()
    book.active.append(["Constituent ID", "Gift Date", "Gift Amount"])
    book.active.append(["E1", datetime(2026, 4, 3), 125.5])
    out = io.BytesIO()
    book.save(out)
    assert [g["gift_date"] for g in read_files([("x.xlsx", out.getvalue())], today=TODAY).gifts] == ["2026-04-03"]
