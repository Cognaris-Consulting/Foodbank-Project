"""The four features Tyler asked for: a suggested next step, talking points, promises with reminders, and new gifts
since the last import. Every donor, gift and date here is invented."""

import json

import pytest
from fastapi.testclient import TestClient

from api.app import app
from data import gifts_seen
from logic import formula, outreach

HEADER = ("CnBio_ID,CnBio_First_Name,CnBio_Last_Name,CnBio_Org_Name,CnBio_Key_Indicator,CnCnstncy_1_01_CodeLong,"
          "CnSolCd_1_01_Solicit_Code,CnPh_1_01_Phone_number,CnPh_1_02_Phone_number,CnAdrPrf_ZIP,"
          "Gf_Gift_ID,Gf_Date,Gf_Amount,Gf_Type,Gf_Pay_method,Gf_Acknowledge")
PEOPLE = {
    # id: (first, last, solicit code, phone, email)
    "X0001": ("Avery", "Inventedson", "", "(936) 555-0101", "avery.x0001@example.org"),
    "X0002": ("Blake", "Madeupton", "", "(936) 555-0102", "blake.x0002@example.org"),
    "X0003": ("Casey", "Fictional", "Do Not Solicit", "(936) 555-0103", "casey.x0003@example.org"),
    "X0004": ("Drew", "Pretendly", "", "(936) 555-0104", "drew.x0004@example.org"),
    "X0005": ("Emery", "Imaginary", "", "(936) 555-0105", "emery.x0005@example.org"),
}
OLD_GIFTS = [
    # Avery: $500 each December for three years, by check; nothing yet this fiscal year.
    ("X0001", "XG01", "12/10/2023", "500", "Cash", "Personal Check", "Acknowledged"),
    ("X0001", "XG02", "12/12/2024", "500", "Cash", "Personal Check", "Acknowledged"),
    ("X0001", "XG03", "12/09/2025", "500", "Cash", "Personal Check", "Acknowledged"),
    ("X0002", "XG04", "03/05/2025", "250", "Cash", "Credit Card", "Acknowledged"),
    ("X0003", "XG05", "04/05/2025", "900", "Cash", "Credit Card", "Acknowledged"),
    ("X0004", "XG06", "05/01/2025", "300", "Cash", "Credit Card", "Acknowledged"),
    ("X0005", "XG07", "06/01/2025", "120", "Cash", "Credit Card", "Acknowledged"),
]
SETTINGS = {"asOf": "2026-12-11"}


def export(extra=()) -> bytes:
    lines = [HEADER]
    for cid, gid, when, amount, gtype, method, ack in list(OLD_GIFTS) + list(extra):
        first, last, code, phone, email = PEOPLE[cid]
        lines.append(f"{cid},{first},{last},,I,Individual,{code},{phone},{email},77301,{gid},{when},{amount},{gtype},{method},{ack}")
    return ("\n".join(lines) + "\n").encode("utf-8")


def load(client, content: bytes, settings=SETTINGS) -> dict:
    response = client.post("/analyze", files=[("files", ("gifts.csv", content, "text/csv"))],
                           data={"settings": json.dumps(settings), "model": "false"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["fileCheck"]["ok"], body["fileCheck"]
    return body


def rank(client, settings) -> dict:
    response = client.post("/rank", json=settings)
    assert response.status_code == 200, response.text
    return response.json()


def row_of(body: dict, cid: str) -> dict | None:
    rows = body["lists"]["thisWeek"] + body["lists"]["all"] + body["everyoneElse"] + body["lists"]["gaveThisYear"]
    return next((r for r in rows if r["constituent_id"] == cid), None)


def detail_of(client, cid: str) -> dict:
    """The full row an opened card gets from GET /donor/{id}."""
    response = client.get(f"/donor/{cid}")
    assert response.status_code == 200, response.text
    return response.json()["row"]


@pytest.fixture
def client():
    return TestClient(app)


# ------------------------------------------------------------------ 1. the next step


def contact(day, kind, reached, outcome=""):
    return {"constituent_id": "X1", "date": day, "contact_kind": kind, "reached": reached, "outcome": outcome, "kind": kind}


PHONE_AND_EMAIL = {"has_phone": True, "has_email": True, "do_not_call": False, "do_not_email": False, "do_not_mail": False}
AS_OF = "2026-12-11"
LAST_GIFT = "2025-12-01"


@pytest.mark.parametrize("donor, contacts, promise, action, text", [
    # Nothing tried yet: call if there is a phone and calling is allowed, else email, else a card.
    (PHONE_AND_EMAIL, [], None, "call", "Call: nothing tried yet"),
    ({**PHONE_AND_EMAIL, "do_not_call": True}, [], None, "email", "Email: nothing tried yet"),
    ({**PHONE_AND_EMAIL, "has_phone": False, "has_email": False}, [], None, "card", "Send a card: nothing tried yet"),
    ({**PHONE_AND_EMAIL, "has_phone": False, "has_email": False, "do_not_mail": True}, [], None, "wait", "No allowed way to reach them"),
    # One voicemail: call again after a few days (and wait if the call was only yesterday).
    (PHONE_AND_EMAIL, [contact("2026-12-01", "call", False, "Left voicemail")], None, "call", "Call again: one voicemail so far"),
    (PHONE_AND_EMAIL, [contact("2026-12-10", "call", False, "No answer")], None, "wait", "Call again from Dec 13, 2026"),
    # Two unanswered calls: email.
    (PHONE_AND_EMAIL, [contact("2026-11-20", "call", False), contact("2026-12-01", "call", False)], None, "email",
     "Email: two calls not answered"),
    # Two emails with no reply: call ("If I've been emailing, the next step is a call"), or a card with no phone.
    (PHONE_AND_EMAIL, [contact("2026-11-20", "email", None), contact("2026-12-01", "email", None)], None, "call",
     "Call: two emails, no reply"),
    ({**PHONE_AND_EMAIL, "has_phone": False}, [contact("2026-11-20", "email", None), contact("2026-12-01", "email", None)],
     None, "card", "Send a card: two emails, no reply"),
    # One email: the CEO's rule again.
    (PHONE_AND_EMAIL, [contact("2026-12-01", "email", None)], None, "call", "Call: one email, no reply"),
    # Reached and no gift after 30 days: a follow-up call (or a card). Under 30 days: wait.
    (PHONE_AND_EMAIL, [contact("2026-10-01", "call", True, "Spoke")], None, "call", "Call: follow up on the Oct 1, 2026 conversation"),
    ({**PHONE_AND_EMAIL, "has_phone": False}, [contact("2026-10-01", "meeting", True)], None, "card",
     "Send a card: follow up on the Oct 1, 2026 conversation"),
    (PHONE_AND_EMAIL, [contact("2026-12-01", "call", True, "Spoke")], None, "wait", "Wait until Dec 31, 2026, then follow up"),
    # A thank-you call is not a try.
    (PHONE_AND_EMAIL, [{**contact("2026-12-01", "call", False), "kind": "thank-you call"}], None, "call", "Call: nothing tried yet"),
    # An open promise: wait until its date. A promise that has come due: follow up.
    (PHONE_AND_EMAIL, [], {"promisedOn": "2026-12-01", "followUpOn": "2026-12-31", "due": False, "source": "board"}, "wait",
     "Wait until Dec 31, 2026: they said they would give"),
    (PHONE_AND_EMAIL, [], {"promisedOn": "2026-11-01", "followUpOn": "2026-12-01", "due": True, "source": "board"}, "call",
     "Call: follow up on their promise"),
])
def test_the_next_step_rules(donor, contacts, promise, action, text):
    step = outreach.next_step_detail(donor, contacts, LAST_GIFT, promise, AS_OF)
    assert (step["action"], step["text"]) == (action, text)
    assert step["why"].endswith(".") and len(step["why"]) < 200


def test_a_gift_resets_the_count():
    """Tries before the last gift do not count: after a gift the story starts again."""
    before = [contact("2025-10-01", "call", False), contact("2025-11-01", "call", False)]
    assert outreach.next_step_detail(PHONE_AND_EMAIL, before, LAST_GIFT, None, AS_OF)["action"] == "call"


def test_the_rules_table_is_one_small_list():
    names = [rule[0] for rule in outreach.NEXT_STEP_RULES]
    assert names[0] == "promise_open" and names[-1] == "nothing_tried" and len(names) == len(set(names))


def test_next_step_end_to_end(client):
    load(client, export())
    for day in ("2026-11-20", "2026-11-27"):
        assert client.post("/activities", json={"constituent_id": "X0002", "date": day, "step": "Contacted",
                                                "channel": "emailed"}).status_code == 200
    body = rank(client, SETTINGS)
    blake = row_of(body, "X0002")
    assert blake["nextStepDetail"]["action"] == "call" and blake["nextStep"] == "call"
    assert blake["nextStepDetail"]["text"] == "Call: two emails, no reply"
    avery = detail_of(client, "X0001")
    assert avery["nextStepDetail"] == {"action": "call", "text": "Call: nothing tried yet",
                                       "why": "No call, email or letter is on record since their last gift."}
    # Every list row carries the next step's action and text (the card face); the reason and the talking points
    # come with the opened card, so short rows stay small.
    assert all(set(r["nextStepDetail"]) == {"action", "text"} and "talkingPoints" not in r and "categoryScores" not in r
               and "promiseDue" in r for r in body["lists"]["all"] + body["everyoneElse"])


# --------------------------------------------------------------- 2. talking points


def test_talking_points(client):
    load(client, export())
    client.post("/activities", json={"constituent_id": "X0001", "date": "2026-11-03", "step": "Responded", "channel": "called",
                                     "result": "spoke", "notes": "INVENTED PRIVATE NOTE about their divorce"})
    body = rank(client, SETTINGS)
    points = detail_of(client, "X0001")["talkingPoints"]
    assert points == ["Last spoke by phone on Nov 3, 2026.", "Gave $500 each December for three years.", "Usually gives by check."]
    everything = json.dumps([detail_of(client, r["constituent_id"])["talkingPoints"]
                             for r in body["lists"]["all"] + body["everyoneElse"]])
    assert "PRIVATE" not in everything and "divorce" not in everything
    # Never padded: a donor with one gift and nothing else gets one point.
    assert detail_of(client, "X0005")["talkingPoints"] == ["Gave once: $120 on Jun 1, 2025."]


def test_talking_points_name_an_open_promise_and_a_connection():
    donor = {**PHONE_AND_EMAIL, "volunteer_hours_last_12_mo": 12, "events_attended": [], "monthly_status": None}
    stats = {"firstCashDate": "2020-01-01", "usualMonth": None, "capacityMethods": ["a donor-advised fund"]}
    promise = {"promisedOn": "2026-11-03", "followUpOn": "2026-12-15", "due": False}
    points = outreach.talking_points(donor, stats, [], [], promise, AS_OF)
    assert points == ["Said on Nov 3, 2026 they would give; follow up on Dec 15, 2026.",
                      "Volunteered 12 hours in the last 12 months.", "Has given through a donor-advised fund."]


# ---------------------------------------------------------------- 3. promises


def test_a_promise_hides_then_resurfaces(client):
    load(client, export([("X0004", "XG20", "12/10/2026", "400", "Cash", "Credit Card", "Acknowledged")]))
    added = client.post("/activities", json={"constituent_id": "X0004", "date": "2026-11-01", "step": "Responded",
                                             "channel": "called", "result": "promised", "follow_up_on": "2026-11-20"})
    assert added.status_code == 200 and added.json()["follow_up_on"] == "2026-11-20"

    # Before the follow-up date: off To contact, on the waiting list with the date.
    body = rank(client, {"asOf": "2026-11-10"})
    assert "X0004" not in {r["constituent_id"] for r in body["lists"]["all"] + body["lists"]["thisWeek"]}
    waiting = body["lists"]["waiting"]
    assert [(w["constituent_id"], w["promisedOn"], w["followUpOn"], w["source"]) for w in waiting] == \
        [("X0004", "2026-11-01", "2026-11-20", "board")]
    assert waiting[0]["nextStepDetail"]["action"] == "wait"
    assert body["lists"]["leftOut"]["waitingOnPromise"] == 1
    assert row_of(body, "X0004")["promiseDue"] is False  # the card is still there for the board (everyoneElse)

    # From the follow-up date, no gift yet: back at the top of To contact, even inside the quiet period.
    body = rank(client, {"asOf": "2026-11-25"})
    top = body["lists"]["thisWeek"][0]
    assert top["constituent_id"] == "X0004" and top["promiseDue"] is True
    assert top["reason"] == "Said on Nov 1, 2026 they would give; no gift yet."
    assert top["talkingPoints"][0] == "Said on Nov 1, 2026 they would give; no gift yet."
    assert body["lists"]["waiting"] == []

    # A money gift dated after the promise closes it.
    body = rank(client, {"asOf": "2026-12-12"})
    assert all(not r["promiseDue"] for r in body["lists"]["all"]) and body["lists"]["waiting"] == []


def test_a_promise_with_no_date_is_followed_up_after_30_days(client):
    load(client, export())
    client.post("/activities", json={"constituent_id": "X0002", "date": "2026-11-01", "step": "Responded",
                                     "channel": "called", "result": "promised"})
    assert rank(client, {"asOf": "2026-11-15"})["lists"]["waiting"][0]["followUpOn"] == "2026-12-01"
    assert rank(client, {"asOf": "2026-12-01"})["lists"]["thisWeek"][0]["constituent_id"] == "X0002"


def test_do_not_solicit_wins_over_a_promise(client):
    load(client, export())
    client.post("/activities", json={"constituent_id": "X0003", "date": "2026-10-01", "step": "Responded",
                                     "channel": "called", "result": "promised", "follow_up_on": "2026-10-15"})
    body = rank(client, SETTINGS)
    assert row_of(body, "X0003") is None and body["lists"]["waiting"] == []


def test_a_bad_follow_up_date_is_refused(client):
    bad = client.post("/activities", json={"constituent_id": "X0002", "date": "2026-11-01", "step": "Responded",
                                           "result": "promised", "follow_up_on": "next week"})
    assert bad.status_code == 400 and "follow-up date" in bad.json()["detail"]


def test_will_give_at_year_end_in_the_export_is_a_promise_due_december_15():
    contacts = [{"constituent_id": "X1", "date": "2026-11-13", "outcome": "Will give at year end", "source": "export"},
                {"constituent_id": "X2", "date": "2026-11-13", "outcome": "Will give", "source": "export"},
                {"constituent_id": "X3", "date": "2026-11-13", "outcome": "Will give at year end", "source": "export"}]
    found = outreach.promises_by_donor(contacts, {"X3": ["2026-12-01"]}, "2026-12-11")
    assert found["X1"] == {"promisedOn": "2026-11-13", "followUpOn": "2026-12-15", "source": "export", "due": False}
    assert found["X2"]["followUpOn"] == "2026-12-13"
    assert "X3" not in found  # the gift came


# ------------------------------------------------------------ 4. new gifts since the last import


def test_two_imports_a_day_apart_show_only_the_second_days_gifts(client, monkeypatch):
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-14")
    first = load(client, export(), {})
    # The first import is the baseline: none of these gifts is from the last 7 days, so nothing is new.
    assert first["newGifts"] == [] and first["newGiftsSummary"]["count"] == 0 and first["newGiftsSummary"]["since"] is None

    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-15")
    overnight = [("X0005", "XG30", "12/14/2026", "1500", "Cash", "Credit Card", "Not Acknowledged"),
                 ("X0002", "XG31", "12/14/2026", "50", "Cash", "Credit Card", "Not Acknowledged"),
                 ("X0004", "XG32", "12/14/2026", "5000", "Pledge", "", "Not Acknowledged")]  # a promise, not money
    second = load(client, export(overnight), {})
    assert [(g["gift_id"], g["amount"], g["forCeo"], g["thanked"], g["firstSeen"]) for g in second["newGifts"]] == \
        [("XG30", 1500, True, False, "2026-12-15"), ("XG31", 50, False, False, "2026-12-15")]
    assert second["newGifts"][0]["display_name"] == "Emery Imaginary" and second["newGifts"][0]["wasContacted"] is False
    assert second["newGiftsSummary"] == {"count": 2, "total": 1550, "forCeo": 1, "since": "2026-12-14", "bigGiftAmount": 1000,
                                         "earlierCount": 0, "earlierTotal": 0,
                                         "text": "2 new gifts since yesterday, $1,550 in all, 1 for a thank-you call from the CEO."}
    # Rows the board can show in Donated, even for a donor nobody contacted.
    emery = next(d for d in second["newGiftDonors"] if d["constituent_id"] == "X0005")
    assert emery == {"constituent_id": "X0005", "display_name": "Emery Imaginary", "constituent_type": "Individual",
                     "kind": "person", "phone": "(936) 555-0105", "email": "emery.x0005@example.org", "hasPhone": True,
                     "hasEmail": True, "giftDate": "2026-12-14", "givenSince": 1500, "giftCount": 1, "bigGift": True,
                     "thanked": False, "wasContacted": False, "doNotSolicit": False}
    # The same answer from /rank and /state.
    assert [g["gift_id"] for g in rank(client, {})["newGifts"]] == ["XG30", "XG31"]
    assert [g["gift_id"] for g in client.get("/state").json()["result"]["newGifts"]] == ["XG30", "XG31"]
    # The setting reaches the back end: saved in Settings, or sent with the ranking.
    client.put("/settings", json={"bigGiftAmount": 2000})
    assert rank(client, {})["newGiftsSummary"]["forCeo"] == 0
    assert rank(client, {"bigGiftAmount": 25})["newGiftsSummary"]["forCeo"] == 2

    # The board thanks Emery. Still on today's list (marked thanked); gone after the next import.
    client.post("/activities", json={"constituent_id": "X0005", "date": "2026-12-15", "step": "Thanked", "channel": "called",
                                     "result": "spoke"})
    after_thanks = rank(client, {})
    assert after_thanks["newGifts"][0]["thanked"] is True
    # A gift already thanked is no longer counted as new, nor as one for the CEO.
    assert (after_thanks["newGiftsSummary"]["count"], after_thanks["newGiftsSummary"]["forCeo"]) == (1, 0)
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-16")
    third = load(client, export(overnight), {})
    assert [g["gift_id"] for g in third["newGifts"]] == ["XG31"]  # not thanked yet: it stays
    assert third["newGiftsSummary"]["since"] == "2026-12-15"
    # XG31 was first seen at the earlier import: it is not new today, it is an earlier gift still to thank.
    assert (third["newGiftsSummary"]["count"], third["newGiftsSummary"]["total"], third["newGiftsSummary"]["earlierCount"]) == (0, 0, 1)
    assert third["newGiftsSummary"]["text"] == "No new gifts since yesterday. 1 earlier gift still to thank."
    # A new gift the next day: counted on its own, with the earlier one said separately.
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-17")
    fourth = load(client, export(overnight + [("X0002", "XG33", "12/16/2026", "40", "Cash", "Credit Card", "Not Acknowledged")]), {})
    assert fourth["newGiftsSummary"]["text"] == "1 new gift since yesterday, $40 in all, plus 1 earlier gift still to thank."


def test_the_first_import_counts_the_last_seven_days(client, monkeypatch):
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-15")
    body = load(client, export([("X0002", "XG40", "12/10/2026", "75", "Cash", "Credit Card", "Not Acknowledged"),
                                ("X0002", "XG41", "11/20/2026", "80", "Cash", "Credit Card", "Not Acknowledged")]), {})
    assert [g["gift_id"] for g in body["newGifts"]] == ["XG40"]
    assert body["newGiftsSummary"]["text"] == "1 new gift in the 7 days before the first import, $75 in all."


def test_a_gift_the_export_marks_thanked_drops_off_after_the_next_import(client, monkeypatch):
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-14")
    load(client, export(), {})
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-15")
    gift = ("X0002", "XG50", "12/14/2026", "60", "Cash", "Credit Card", "Not Acknowledged")
    assert [g["gift_id"] for g in load(client, export([gift]), {})["newGifts"]] == ["XG50"]
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-16")
    assert load(client, export([gift[:-1] + ("Acknowledged",)]), {})["newGifts"] == []


def test_the_sample_never_touches_the_gift_store(client):
    assert client.get("/sample", params={"model": "false"}).status_code == 200
    assert not gifts_seen.ever_saved()
    body = rank(client, {})
    assert body["newGifts"] == [] and body["newGiftsSummary"] is None and body["newGiftDonors"] == []


def test_the_store_holds_keys_and_dates_only(client, monkeypatch, tmp_path):
    monkeypatch.setattr(formula, "today_iso", lambda: "2026-12-14")
    load(client, export(), {})
    held = json.loads((tmp_path / "gifts-seen.json").read_text())
    assert set(held) == {"imports", "seen"} and held["imports"] == ["2026-12-14"]
    assert set(held["seen"]) == {g[1] for g in OLD_GIFTS} and set(held["seen"].values()) == {"2026-12-14"}
    assert "Avery" not in json.dumps(held)
    assert gifts_seen.gift_key({"gift_id": "row-3", "constituent_id": "X1", "gift_date": "2026-01-02", "amount": 25}) == \
        "X1|2026-01-02|25.00"
