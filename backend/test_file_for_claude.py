"""The file for Claude: nothing a person typed can reach it.

Every input file's text columns get a canary, one column at a time. The file for Claude is then built in both detail
modes (and through the API in both formats), and must hold no canary, no email, no phone number, no ZIP and no street
address. All data here is invented.
"""

import csv
import io
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from data import exports
from data.files import read_files
from logic.formula import build_call_lists

ROOT = Path(__file__).resolve().parents[1]
INCORRECT = ROOT / "docs" / "flex-video" / "test-files" / "incorrect"
SAMPLE = ROOT / "public" / "sample"

CANARY = "ZZNAME Canary Person; ZZADDR 12 Canary Lane; (936) 555-0177; canary@example.org; ZZNOTE free text 77399"
MARKERS = ("zzname", "zzaddr", "zznote", "canary", "555-0177", "77399", "free text")
EMAIL = re.compile(r"[^\s@\"]+@[^\s@\"]+")
PHONE = re.compile(r"(?<!\d)\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?!\d)")
APPEALS = "appeal_code,appeal_name,channel,starts,fiscal_year\r\n25HOL-DM,Holiday mail appeal,Direct mail,2025-11-15,FY26\r\n"


def _tables() -> dict[str, list[list[str]]]:
    tables = {n: list(csv.reader(io.StringIO((INCORRECT / n).read_text(encoding="utf-8-sig")))) for n in ("donors.csv", "gifts.csv", "contacts.csv")}
    tables["appeals.csv"] = list(csv.reader(io.StringIO(APPEALS)))
    return tables


def _to_bytes(rows: list[list[str]]) -> bytes:
    out = io.StringIO(newline="")
    csv.writer(out, lineterminator="\r\n").writerows(rows)
    return out.getvalue().encode("utf-8")


def _build_all(tables) -> list[tuple[str, str]]:
    data = read_files([(name, _to_bytes(rows)) for name, rows in tables.items()])
    lists = build_call_lists(data)
    return [(detail, exports.file_for_claude(lists, data.donors, detail)["content"].decode("utf-8")) for detail in ("full", "deidentified")]


def _leaks(text: str) -> list[str]:
    """What is wrong with a built file, as labels (never the leaked text itself)."""
    lower = text.lower()
    found = [f"marker {m}" for m in MARKERS if m in lower]
    if EMAIL.search(text):
        found.append("email-shaped text")
    if PHONE.search(text):
        found.append("phone-shaped text")
    return found


TEXT_COLUMNS = [(name, column) for name, rows in _tables().items() for column in rows[0]]


@pytest.mark.parametrize(("file_name", "column"), TEXT_COLUMNS)
def test_a_canary_in_any_input_column_never_reaches_the_file_for_claude(file_name, column):
    for every_row in (True, False):
        tables = _tables()
        rows = tables[file_name]
        at = rows[0].index(column)
        for i, row in enumerate(rows[1:]):
            if every_row or i % 2 == 0:
                row[at] = CANARY
        for detail, text in _build_all(tables):
            assert _leaks(text) == [], f"{file_name}:{column} ({'every' if every_row else 'alternate'} row, {detail})"


def test_mistake_26_contact_type_holding_a_name_phone_and_address():
    """The teammate's case, unchanged: the file builds, and the typed note becomes a category."""
    data = read_files([(n, (INCORRECT / n).read_bytes()) for n in ("donors.csv", "gifts.csv", "contacts.csv")])
    lists = build_call_lists(data)
    for detail in ("full", "deidentified"):
        text = exports.file_for_claude(lists, data.donors, detail)["content"].decode("utf-8")
        assert "555-0199" not in text and "Example Rd" not in text and "Lark" not in text
        assert _leaks(text) == []
    rows = list(csv.reader(io.StringIO(exports.file_for_claude(lists, data.donors)["content"].decode("utf-8"))))
    at = rows[0].index("last_contact_type")
    assert {r[at] for r in rows[1:]} <= {"", "call", "email", "card", "meeting", "tour", "event", "other"}
    t0019 = [r for r in rows[1:] if r[0] == "T0019"]
    assert t0019 and all(r[at] == "other" for r in t0019)


def test_contact_types_map_to_the_tools_own_words():
    for typed, expected in (("Phone call", "call"), ("Thank-you card", "card"), ("Warehouse tour", "tour"), ("Meeting", "meeting"),
                            ("Event conversation", "event"), ("Email", "email"), ("  PHONE CALL ", "call"), ("", ""), (None, ""),
                            ("Called Lark at 936-555-0199, 45 Example Rd", "other"), ("Failed-card follow-up", "other")):
        assert exports.claude_cell("contact_type", typed) == expected


def test_a_donor_id_that_is_not_shaped_like_an_id_is_replaced_by_the_code():
    """Full mode sends the donor ID. If an export used an email or a name as the ID, the tool's own code goes instead."""
    for fake_id in ("vale.trialstone@example.org", "ZZNAME Canary Person", "(936) 555-0177"):
        tables = _tables()
        for name in ("donors.csv", "gifts.csv", "contacts.csv"):
            at = tables[name][0].index("constituent_id")
            for row in tables[name][1:]:
                if row[at].strip().upper() == "T0019":
                    row[at] = fake_id
        for detail, text in _build_all(tables):
            assert fake_id.lower() not in text.lower(), detail
            assert _leaks(text) == [], detail


@pytest.mark.parametrize("typed", ["Called Vale", "Trialstone, Vale", "V. Trialstone", "Vale Trialstone", "Vale  Trialstone",
                                   "same household as T0001", "(936) 555-0128", "donor.t0019@example.org", "77301", "45 Example Rd",
                                   'Vale "Val" Trialstone'])
def test_the_second_hunts_variants_in_contact_type(typed):
    tables = _tables()
    rows = tables["contacts.csv"]
    cid, ctype = rows[0].index("constituent_id"), rows[0].index("contact_type")
    for row in rows[1:]:
        if row[cid].strip().upper() == "T0019":
            row[ctype] = typed
    for detail, text in _build_all(tables):
        assert typed.lower() not in text.lower(), detail
        assert "trialstone" not in text.lower() and "vale" not in text.lower(), detail
        assert _leaks(text) == [], detail


def test_the_sample_file_for_claude_still_holds_the_real_values(tmp_path):
    """The sample's reasons and connection notes are the tool's own sentences, so they all still go out unchanged."""
    from data.files import read_folder

    data = read_folder(SAMPLE)
    lists = build_call_lists(data)
    rows = list(csv.reader(io.StringIO(exports.file_for_claude(lists, data.donors)["content"].decode("utf-8"))))
    col = rows[0].index
    listed = [r for _, r in exports._listed(lists)]
    assert [r[col("reason")] for r in rows[1 + len(lists["thankFirst"]):]] == [r["reason"] for r in listed]
    assert [r[col("reason")] for r in rows[1:1 + len(lists["thankFirst"])]] == [t["reason"] for t in lists["thankFirst"]]
    expected = ["; ".join(f["label"] for f in r["factors"] if f["group"] != "capacity") for r in listed]
    assert [r[col("connections")] for r in rows[1 + len(lists["thankFirst"]):]] == expected
    assert {r[col("last_contact_type")] for r in rows[1:]} <= {"", "call", "email", "card", "meeting", "tour", "event", "other"}


def test_typed_text_in_a_reason_or_connection_is_dropped_not_sent():
    data = read_files([(n, (INCORRECT / n).read_bytes()) for n in ("donors.csv", "gifts.csv", "contacts.csv")])
    lists = build_call_lists(data)
    first = lists["thisWeek"][0]
    leaky = {**lists, "thisWeek": [{**first, "reason": first["reason"] + " Called Lark at 936-555-0199.",
                                    "factors": first["factors"] + [{"group": "connection", "label": "ZZNOTE Lark's cousin", "boost": 0.1, "invented": False}],
                                    "nextStep": "call Lark", "kind": "Lark"}] + lists["thisWeek"][1:]}
    for detail in ("full", "deidentified"):
        text = exports.file_for_claude(leaky, data.donors, detail)["content"].decode("utf-8")
        assert "lark" not in text.lower() and "zznote" not in text.lower() and _leaks(text) == []


@pytest.mark.parametrize(("column", "value", "what"), [
    ("reason", "Email canary@example.org", "an email address"),
    ("reason", "Ring 936-555-0177", "a phone number"),
    ("connections", "Lives in 77301", "a ZIP code"),
    ("connections", "Lives at 45 Example Rd", "a street address"),
    ("reason", "Gave $100 last year, ask Lark.", "text the tool did not write"),
    # Words with no a-z letters used to pass the word check: a name in another script, or look-alike letters.
    ("connections", "\u041b\u0430\u0440\u043a \u0422\u0440\u0430\u0439\u043b\u0441\u0442\u043e\u0443\u043d", "a character the tool does not write"),
    ("reason", "\u738b\u82b3", "a character the tool does not write"),
    ("last_contact_type", "\u0441all", "a character the tool does not write"),
    ("constituent_id", "T\u0660019", "a character the tool does not write"),
])
def test_the_last_check_refuses_and_names_the_column_not_the_value(column, value, what):
    header = exports.CLAUDE_COLUMNS
    row = [""] * len(header)
    row[header.index(column)] = value
    with pytest.raises(exports.NamesInClaudeFile) as problem:
        exports.check_claude_rows(header, [row], [], full=True)
    message = str(problem.value)
    assert column in message and what in message and value not in message


def test_the_last_check_still_refuses_a_donor_name():
    donors = [{"constituent_id": "T0019", "display_name": "Vale Trialstone"}]
    header = exports.CLAUDE_COLUMNS
    row = [""] * len(header)
    row[header.index("connections")] = "Toured the warehouse in the last 12 months"
    exports.check_claude_rows(header, [row], donors, full=True)  # the tool's own words pass
    row[header.index("connections")] = "Toured the warehouse with Vale"
    with pytest.raises(exports.NamesInClaudeFile):
        exports.check_claude_rows(header, [row], donors, full=True)


def test_activity_notes_and_labels_never_reach_the_file_for_claude(tmp_path, monkeypatch):
    """Through the API, in both formats and both detail modes, with the teammate's set loaded."""
    from api import app as app_module
    from api.app import app
    from data import activity_log, claude_codes, labels

    for fn in (activity_log.load, activity_log.add, activity_log.clear, activity_log.replace_all):
        monkeypatch.setattr(fn, "__defaults__", (tmp_path / "log.json",))
    monkeypatch.setattr(activity_log, "LOG_PATH", tmp_path / "log.json")
    monkeypatch.setattr(labels.load, "__defaults__", (tmp_path / "labels.json",))
    monkeypatch.setattr(labels.save, "__defaults__", (tmp_path / "labels.json",))
    monkeypatch.setattr(claude_codes.codes_for, "__defaults__", (tmp_path / "codes.json",))
    app_module._loaded.update({"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "result": None, "source": None})
    client = TestClient(app)
    files = [("files", (n, (INCORRECT / n).read_bytes(), "text/csv")) for n in ("donors.csv", "gifts.csv", "contacts.csv")]
    assert client.post("/analyze", files=files, data={"model": "false"}).status_code == 200
    assert client.post("/activities", json={"constituent_id": "T0019", "date": "2026-12-11", "step": "Contacted", "channel": "called",
                                            "notes": CANARY}).status_code == 200
    assert client.put("/labels", json={"all": ["ZZNAME Canary"], "byDonor": {"T0019": ["ZZNAME Canary"]}}).status_code == 200
    for fmt in ("csv", "xlsx"):
        for detail in ("full", "deidentified"):
            response = client.get("/export/for-claude", params={"format": fmt, "detail": detail})
            assert response.status_code == 200, (fmt, detail)
            assert _leaks(response.text) == [] and "lark" not in response.text.lower(), (fmt, detail)
    assert "zznote" in client.get("/export/activities").text.lower()  # the staff file still has the notes


def test_a_trailing_line_break_does_not_pass_as_an_id_or_date():
    # Python's "$" also matches before a final line break; the browser's does not. The gate must agree with it.
    assert exports.claude_cell("id", "T0019\n") == ""
    assert exports.claude_cell("code", "Donor 001\n") == ""
    assert exports.claude_cell("date", "2026-01-05\n") == ""
    assert exports.claude_cell("id", "T0019") == "T0019"
