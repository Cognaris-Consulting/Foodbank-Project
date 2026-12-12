"""Re-sync on each new export: the board follows the new file, safely. All data is the invented sample."""

import csv
import io
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api import app as app_module
from api.app import app
from data import activity_log, exports, resync
from data.files import DonorData, read_files
from data.next_week import NEW_DONOR_NAME, make_next_week

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "public" / "sample"
FULL_SETTINGS = {"asOf": "2026-12-11", "steps": ["To contact", "Contacted", "Responded", "Donated"]}  # as the screen sends them


def sample_files():
    return [(p.name, p.read_bytes()) for p in sorted(SAMPLE.iterdir()) if p.suffix == ".csv" and "ANSWER_KEY" not in p.name.upper()]


@pytest.fixture
def client():
    app_module._loaded.update({"data": None, "lists": None})
    return TestClient(app)


def upload(client, files, settings=FULL_SETTINGS):
    response = client.post("/analyze", files=[("files", (n, c, "text/csv")) for n, c in files],
                           data={"settings": json.dumps(settings), "model": "false"})
    assert response.status_code == 200, response.text
    return response.json()


def log(client, cid, step, when, **extra):
    response = client.post("/activities", json={"constituent_id": cid, "date": when, "step": step, **extra})
    assert response.status_code == 200
    return response.json()


@pytest.fixture
def week(client):
    """Load the sample (baseline), move eight donors on the board as staff would, then build next week's file."""
    first = upload(client, sample_files())
    ids = [r["constituent_id"] for r in first["lists"]["thisWeek"]]
    a, b, c, same_day, recurring, in_kind, removed, dns = ids[:8]
    for cid in (a, b, c, same_day, recurring, in_kind, removed, dns):
        log(client, cid, "Contacted", "2026-12-11", channel="called", result="spoke")
    log(client, c, "Responded", "2026-12-12", notes="Said a check is coming")
    caller = ids[8]  # a call that went to voicemail: the card stays in To contact
    log(client, caller, "To contact", "2026-12-12", channel="called", result="left_voicemail")
    files, plan = make_next_week(sample_files(), activity_log.load())
    return {"first": first, "files": files, "plan": plan, "a": a, "b": b, "c": c, "caller": caller}


def staff_count():
    return len(activity_log.load())


def stages():
    return {cid: e["stage"] for cid, e in activity_log.stage_by_donor(activity_log.load()).items()}


# ------------------------------------------------------------------ the headline cases (written first)


def test_first_load_is_a_baseline_and_adds_nothing(client):
    result = upload(client, sample_files())
    assert result["changes"]["firstLoad"] and result["changes"]["sentences"][0].startswith("Baseline saved")
    assert activity_log.load() == []  # no flood of old Raiser's Edge contacts onto the board
    saved = json.loads(resync.LAST_LOAD_PATH.read_text())
    assert saved["latestGiftDate"] == "2026-12-08" and len(saved["donorIds"]) == 906
    # The sample re-saved (renamed, other line endings) is the same export.
    resaved = [(n.replace(".csv", " (1).csv"), c.replace(b"\r\n", b"\n")) for n, c in sample_files()]
    again = upload(client, resaved)
    assert again["changes"]["sameAsLast"] and activity_log.load() == []


def test_contacted_donors_with_a_new_gift_move_to_donated(client, week):
    before = staff_count()
    result = upload(client, week["files"])
    changes = result["changes"]
    moved = {m["constituent_id"]: m for m in changes["movedToDonated"]}
    assert set(moved) == set(week["plan"]["movers"]) == {week["a"], week["b"], week["c"]}
    assert changes["donatedTotal"] == 1750.0
    assert changes["sentences"][0] == "3 donors you contacted gave $1,750 since the last file and moved to Donated."
    now = stages()
    assert all(now[cid] == "Donated" for cid in moved)
    added = activity_log.load()[before:]
    exported = [a for a in added if a["source"] == "export"]
    assert len(exported) == 3 and all(a["notes"] == "Seen in export" and a["gift_id"].startswith("GNW") for a in exported)
    # The lists moved too: the screen sent asOf 2026-12-11, but the export has gifts to 2026-12-15.
    assert result["lists"]["asOf"] == week["plan"]["latestGiftDate"] == "2026-12-15"
    # Cards on the board but off the lists are returned with their stage.
    off = {c["constituent_id"]: c for c in result["offList"]}
    assert all(off.get(cid, {}).get("stage", "Donated") == "Donated" for cid in moved)


def test_same_file_twice_changes_nothing(client, week):
    upload(client, week["files"])
    count, last = staff_count(), resync.LAST_LOAD_PATH.read_text()
    again = upload(client, week["files"])
    assert again["changes"]["sameAsLast"] and staff_count() == count and resync.LAST_LOAD_PATH.read_text() == last
    # Not just the fingerprint shortcut: the same content under another fingerprint adds nothing either.
    data = read_files(week["files"])
    result = app_module.analyze(data, resync.effective_settings({}, data), with_model=False)
    resync.sync(data, result, fingerprint_value="something-else")
    assert staff_count() == count and result["changes"]["movedToDonated"] == [] and result["changes"]["crmContactsAdded"] == 0
    # And with last-load.json deleted, the next load is a baseline again.
    resync.reset()
    assert upload(client, week["files"])["changes"]["firstLoad"] and staff_count() == count


def test_older_file_warns_and_moves_nobody_back(client, week):
    upload(client, week["files"])
    count, last, before = staff_count(), resync.LAST_LOAD_PATH.read_text(), stages()
    older = upload(client, sample_files())
    assert older["changes"]["olderThanLast"]
    assert older["changes"]["sentences"] == [
        "This file is older than the last one (gifts to 2026-12-08, last was 2026-12-15). Nobody was moved."]
    assert staff_count() == count and stages() == before and resync.LAST_LOAD_PATH.read_text() == last


# ------------------------------------------------------------------ the rest of the rules


def test_gifts_that_must_not_move_anyone(client, week):
    plan = week["plan"]
    changes = upload(client, week["files"])["changes"]
    moved = {m["constituent_id"] for m in changes["movedToDonated"]}
    assert not moved & {plan["sameDay"], plan["recurring"], plan["inKind"]}
    now = stages()
    assert now[plan["sameDay"]] == now[plan["recurring"]] == now[plan["inKind"]] == "Contacted"
    same_day = [r for r in changes["needsReview"] if r["constituent_id"] == plan["sameDay"]]
    assert same_day and same_day[0]["reason"] == "same_day_gift"


def test_undo_puts_the_card_back_and_the_gift_never_moves_it_again(client, week):
    changes = upload(client, week["files"])["changes"]
    move = next(m for m in changes["movedToDonated"] if m["constituent_id"] == week["c"])
    response = client.post(f"/activities/{move['activity_id']}/undo")
    assert response.status_code == 200 and response.json()["step"] == "Responded" and response.json()["source"] == "undo"
    assert stages()[week["c"]] == "Responded"
    assert client.post(f"/activities/{move['activity_id']}/undo").status_code == 400
    assert client.post("/activities/nope/undo").status_code == 404
    # The same gifts again (a re-saved file with one more unrelated row): C is not moved again.
    data = read_files(week["files"])
    result = app_module.analyze(data, resync.effective_settings({}, data), with_model=False)
    resync.sync(data, result, fingerprint_value="re-saved")
    assert result["changes"]["movedToDonated"] == [] and stages()[week["c"]] == "Responded"


def test_undo_wins_over_a_gift_dated_later_than_the_undo(tmp_path):
    """The board folds in the order written, so an undo typed today beats a Donated record dated next week."""
    acts = [{"id": "1", "constituent_id": "C1", "date": "2026-12-11", "step": "Contacted"},
            {"id": "2", "constituent_id": "C1", "date": "2026-12-30", "step": "Donated", "source": "export", "gift_id": "G9"},
            {"id": "3", "constituent_id": "C1", "date": "2026-12-12", "step": "Contacted", "source": "undo", "undoes": "2"}]
    assert activity_log.stage_by_donor(acts)["C1"]["stage"] == "Contacted"


def test_gift_after_first_contact_counts_even_after_a_later_note():
    """Contacted 12-09, Responded 12-10, check dated 12-10: it is after the contact that started the round, so it moves."""
    data = DonorData(donors=[{"constituent_id": "C1", "display_name": "Invented Person", "do_not_solicit": False, "monthly_status": None}],
                     gifts=[{"gift_id": "G1", "constituent_id": "C1", "gift_date": "2026-12-10", "amount": 40.0, "kind": "one_time",
                             "gift_type": "One-time", "acknowledged": False}],
                     files=[{"kind": k} for k in ("donors", "gifts", "contacts")])
    result = {"lists": {"thisWeek": [], "thankFirst": [], "asOf": "2026-12-11"}}
    acts = [{"id": "1", "constituent_id": "C1", "date": "2026-12-09", "step": "Contacted"},
            {"id": "2", "constituent_id": "C1", "date": "2026-12-10", "step": "Responded"}]
    prev = {"version": 1, "fingerprint": "old", "latestGiftDate": "2026-12-08", "donorIds": ["C1"], "giftIds": []}
    records, changes, _ = resync.reconcile(data, result, acts, prev, today="2026-12-12")
    assert [r["gift_id"] for r in records] == ["G1"] and changes["donatedTotal"] == 40.0
    # An event ticket goes to a person instead of moving the card.
    data.gifts[0]["kind"], data.gifts[0]["gift_type"] = "event", "Event registration"
    records, changes, _ = resync.reconcile(data, result, acts, prev, today="2026-12-12")
    assert records == [] and changes["needsReview"][0]["reason"] == "event_or_other_gift"


def test_crm_contacts_are_added_once_and_not_when_staff_logged_them(client, week):
    plan = week["plan"]
    upload(client, week["files"])
    crm = [a for a in activity_log.load() if a.get("source") == "crm"]
    assert [a["constituent_id"] for a in crm] == [plan["crmCall"]] and crm[0]["step"] == "Contacted"
    assert plan["mirroredCrm"] == [week["caller"]]  # staff logged that call in the tool; it is not added again
    data = read_files(week["files"])
    result = app_module.analyze(data, resync.effective_settings({}, data), with_model=False)
    resync.sync(data, result, fingerprint_value="again")
    assert len([a for a in activity_log.load() if a.get("source") == "crm"]) == 1


def test_missing_and_do_not_solicit_donors_are_held_with_history_kept(client, week):
    plan = week["plan"]
    result = upload(client, week["files"])
    off = {c["constituent_id"]: c for c in result["offList"]}
    assert off[plan["removed"]]["hold"] == "missing" and off[plan["removed"]]["stage"] == "Contacted"
    assert off[plan["removed"]]["display_name"] == ""  # the name left with the export; it is not kept
    assert any(a["constituent_id"] == plan["removed"] for a in activity_log.load())
    assert off[plan["doNotSolicit"]]["hold"] == "do_not_solicit"
    reasons = {(r["constituent_id"], r["reason"]) for r in result["changes"]["needsReview"]}
    assert (plan["removed"], "missing") in reasons and (plan["doNotSolicit"], "do_not_solicit") in reasons
    assert result["changes"]["newDonors"] == 1 and result["changes"]["thanked"] == 1
    assert "1 donor is now marked do not solicit." in result["changes"]["sentences"]


def test_review_items_stay_until_dismissed_and_are_raised_once(client, week):
    upload(client, week["files"])
    open_items = resync.load_last()["openReview"]
    assert open_items
    key = open_items[0]["key"]
    assert client.post("/review/dismiss", json={"key": key}).status_code == 200
    assert client.post("/review/dismiss", json={"key": key}).status_code == 404
    data = read_files(week["files"])
    result = app_module.analyze(data, resync.effective_settings({}, data), with_model=False)
    resync.sync(data, result, fingerprint_value="re-saved")
    assert key not in {r["key"] for r in result["changes"]["needsReview"]}
    assert len(result["changes"]["needsReview"]) == len(open_items) - 1


def test_partial_load_is_read_only(client, week):
    upload(client, week["files"])
    count, last = staff_count(), resync.LAST_LOAD_PATH.read_text()
    gifts_only = [(n, c) for n, c in week["files"] if "gift" in n]
    result = upload(client, gifts_only)
    assert result["changes"]["partial"] and staff_count() == count and resync.LAST_LOAD_PATH.read_text() == last


def test_a_gift_dated_decades_ahead_does_not_stop_sync(client):
    upload(client, sample_files())
    files = dict(sample_files())
    name = next(n for n in files if "gift" in n)
    files[name] += b'GTYPO1,C104201,2062-12-01,10.00,Check,UNSOL,General operating,One-time,no,\r\n'
    result = upload(client, list(files.items()))
    assert result["changes"]["futureDatedGifts"] == 1 and not result["changes"]["olderThanLast"]
    assert resync.load_last()["latestGiftDate"] == "2026-12-08" and result["lists"]["asOf"] == "2026-12-11"


def test_duplicate_gift_rows_count_once():
    files = dict(sample_files())
    name = next(n for n in files if "gift" in n)
    line = files[name].splitlines()[1]
    files[name] += line + b"\r\n"
    data = read_files(list(files.items()))
    assert len(data.gifts) == 3021 and any("repeated a gift ID" in w for w in data.warnings)


# ------------------------------------------------------------------ privacy


def test_last_load_and_the_file_for_claude_hold_no_names(client, week):
    result = upload(client, week["files"])
    names = [d["display_name"].lower() for d in app_module._loaded["data"].donors if len(d["display_name"]) >= 3]
    saved = resync.LAST_LOAD_PATH.read_text().lower()
    assert "display_name" not in saved and NEW_DONOR_NAME.lower() not in saved
    assert not any(n in saved for n in names)
    # The file for Claude has exactly its fixed columns: none of the sync fields can reach it.
    full = client.get("/export/for-claude")
    assert full.status_code == 200 and full.headers["x-has-names"] == "no"
    header = next(csv.reader(io.StringIO(full.text)))
    assert header == exports.CLAUDE_COLUMNS
    assert not any(n in full.text.lower() for n in names)
    strict = client.get("/export/for-claude", params={"detail": "deidentified"}).text
    assert next(csv.reader(io.StringIO(strict))) == exports.CLAUDE_COLUMNS_DEIDENTIFIED
    assert week["plan"]["removed"] not in strict and week["a"] not in strict
    assert "changes" not in result["lists"] and "offList" not in result["lists"]


def test_activities_export_holds_only_what_staff_did(client, week):
    upload(client, week["files"])
    text = client.get("/export/activities").text
    rows = list(csv.DictReader(io.StringIO(text)))
    staff = [a for a in activity_log.load() if a.get("source", "staff") == "staff"]
    assert len(rows) == len(staff) and not any(r["notes"] in ("Seen in export",) for r in rows)


def test_next_week_sample_loaded_twice_is_the_same_export(client):
    """The demo button pressed twice: re-sync's own records must not change the generated file, so nothing moves again."""
    first = client.get("/sample?model=false").json()
    log(client, first["lists"]["thisWeek"][0]["constituent_id"], "Contacted", "2026-12-11", channel="called", result="spoke")
    files_before, _ = make_next_week(sample_files(), activity_log.load())
    once = client.get("/sample/next-week?model=false").json()
    assert len(once["changes"]["movedToDonated"]) == 1
    count = staff_count()
    assert make_next_week(sample_files(), activity_log.load())[0] == files_before
    twice = client.get("/sample/next-week?model=false").json()
    assert twice["changes"]["sameAsLast"] and staff_count() == count


# ------------------------------------------------------------------ the wired board (main) and re-sync together


def test_the_screens_whole_log_never_erases_a_resync_move(client, week):
    """The wired board saves its whole log with PUT /activities after every change. That must replace staff's records
    only: a move to Donated seen in an export stays, Undo still works, and /rank (the sliders) shows the stage."""
    result = upload(client, week["files"])
    moved = result["changes"]["movedToDonated"][0]
    cid, activity_id = moved["constituent_id"], moved["activity_id"]
    staff = [a for a in activity_log.load() if activity_log.source_of(a) == "staff"]
    # The screen's copy: staff's records only, the first one undone on screen (dropped), plus a new one.
    screen = [{k: a[k] for k in ("id", "constituent_id", "date", "step", "channel", "result", "notes")} for a in staff[1:]]
    screen.append({"id": "anewscreen1", "constituent_id": week["caller"], "date": "2026-12-15", "step": "Contacted",
                   "channel": "emailed", "result": None, "notes": ""})
    assert client.put("/activities", json=screen).json() == {"saved": len(screen)}
    log_now = activity_log.load()
    assert staff[0]["id"] not in {a["id"] for a in log_now}
    assert {a["id"] for a in log_now if activity_log.source_of(a) == "staff"} == {a["id"] for a in screen}
    assert any(a["id"] == activity_id and a["source"] == "export" for a in log_now)
    assert stages()[cid] == "Donated"
    # A tool record sent back by the screen is kept as the back end wrote it, not turned into a staff record.
    echoed = screen + [{**next(a for a in log_now if a["id"] == activity_id), "source": "staff", "amount": 1}]
    client.put("/activities", json=echoed)
    assert next(a for a in activity_log.load() if a["id"] == activity_id)["amount"] == moved["amount"]
    ranked = client.post("/rank", json=FULL_SETTINGS).json()
    rows = {r["constituent_id"]: r["stage"] for key in ("thisWeek", "forDirector", "all") for r in ranked["lists"][key]}
    rows.update({c["constituent_id"]: c["stage"] for c in ranked["offList"]})
    assert rows[cid] == "Donated" and ranked["changes"]["movedToDonated"]
    assert client.post(f"/activities/{activity_id}/undo").status_code == 200
    assert stages()[cid] != "Donated"
