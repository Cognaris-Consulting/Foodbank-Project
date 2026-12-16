"""The file reader on exports shaped like a real Raiser's Edge export. Every donor, gift and name here is invented.

Nobody has seen the food bank's real export yet, so these cover the shapes it is likely to take: one file with a
row per gift and the donor repeated on every row, in several heading styles; a workbook with a sheet per export;
the event's separate files; and the messes real exports carry.
"""

from __future__ import annotations

import io
from datetime import datetime
from pathlib import Path

import pytest

from data import column_map, columns, vocab
from data.files import check_files, read_files, to_iso_date, to_number

HERE = Path(__file__).resolve().parent
TEST_FILES = HERE.parent / "docs" / "flex-video" / "test-files"
TODAY = "2026-12-15"


def read(*files, maps=None):
    return read_files([(name, text.encode("utf-8") if isinstance(text, str) else text) for name, text in files],
                      column_maps=maps, today=TODAY)


def donors_by_id(data):
    return {d["constituent_id"]: d for d in data.donors}


def cash_total(data, cid):
    return sum(g["amount"] for g in data.gifts if g["constituent_id"] == cid and g["counts_as_money"])


# ---------------------------------------------------------------- one file, several heading styles

SNAKE = """constituent_id,display_name,constituent_type,do_not_solicit,assigned_to,gift_id,gift_date,amount,gift_type,payment_method,acknowledged
Q1,Old Name,Individual,no,Maria T.,QG1,2025-01-10,100,One-time,Check,yes
Q1,New Name,Individual,no,Tom R.,QG2,2026-03-10,200,One-time,Check,yes
Q2,Pat Invented,Household,no,,QG3,2026-02-01,50,Recurring,Recurring card,yes
Q2,Pat Invented,Household,yes,,QG4,2025-02-01,50,Recurring,Recurring card,yes
"""

TITLE_CASE = """Constituent ID,Name,Constituent Type,Gift Date,Gift Amount,Gift Type,Payment Method,Solicit Codes,Assigned Solicitor,Preferred Phone,Email Address,Acknowledge Date
Q1,New Name,Individual,3/10/2026,$200.00,Cash,Personal Check,,Tom R.,(936) 555-0111,q1@example.org,3/11/2026
Q1,Old Name,Individual,1/10/2025,$100.00,Cash,Personal Check,,Maria T.,(936) 555-0111,q1@example.org,1/12/2025
Q2,Pat Invented,Household,2/1/2026,$50.00,Recurring Gift Pay-Cash,Credit Card,,,(936) 555-0112,,
Q2,Pat Invented,Household,2/1/2025,$50.00,Recurring Gift Pay-Cash,Credit Card,Do Not Solicit,,(936) 555-0112,,
"""

NXT = """Lookup ID,Name,Gift date,Gift amount,Gift type,Payment method,Fund description,Appeal ID,Acknowledgement status,Solicit codes
Q1,New Name,10-Mar-2026,200,Donation,Check,General,26SPR,Acknowledged,
Q1,Old Name,"Jan 10, 2025",100,Donation,Check,General,25WIN,Acknowledged,
Q2,Pat Invented,1-Feb-26,50,Recurring gift payment,Credit card,General,UNSOL,Acknowledged,
Q2,Pat Invented,1-Feb-25,50,Recurring gift payment,Credit card,General,UNSOL,Acknowledged,do not solicit
"""


@pytest.mark.parametrize("text", [SNAKE, TITLE_CASE, NXT], ids=["snake_case", "Title Case", "NXT"])
def test_one_file_export_gives_gifts_and_donors(text):
    data = read(("export.csv", text))
    donors = donors_by_id(data)
    assert set(donors) == {"Q1", "Q2"} and len(data.gifts) == 4
    assert cash_total(data, "Q1") == 300 and cash_total(data, "Q2") == 100
    assert donors["Q1"]["display_name"] == "New Name"  # the newest gift's row wins
    assert donors["Q2"]["do_not_solicit"] is True  # "do not solicit" on any row wins
    assert donors["Q1"]["do_not_solicit"] is False
    assert {g["kind"] for g in data.gifts if g["constituent_id"] == "Q1"} == {"one_time"}
    assert {g["kind"] for g in data.gifts if g["constituent_id"] == "Q2"} == {"recurring"}
    assert data.latest_gift_date == "2026-03-10"
    assert data.unrecognised == {} and data.column_questions == []
    assert not any("contact" in w.lower() for w in data.warnings)  # no contact log is normal now
    check = check_files(data)
    assert check["ok"] and check["cautions"] == [] and check["items"][0]["fileName"] == "export.csv"


def test_raisers_edge_7_export_with_title_rows():
    """backend/fixtures/re-one-file-export.csv: RE7 export headings (CnBio_, Gf_, CnSolCd_1_01_), title and blank rows on top."""
    data = read_files([("re.csv", (HERE / "fixtures" / "re-one-file-export.csv").read_bytes())], today=TODAY)
    donors = donors_by_id(data)
    assert list(sorted(donors)) == ["X0001", "X0002", "X0003", "X0004", "X0005"]
    # First + Last joined; an organization's name; Key Indicator O makes it an organization.
    assert donors["X0001"]["display_name"] == "Avery Inventedson" and donors["X0001"]["kind"] == "person"
    assert donors["X0002"]["display_name"] == "Invented Widgets LLC" and donors["X0002"]["kind"] == "organization"
    assert donors["X0001"]["assigned_to"] == "Tom R."  # from the newest gift's row
    # An email typed in the second phone slot is read as the email.
    assert donors["X0001"]["email"] == "avery.x0001@example.org" and donors["X0001"]["has_email"] is True
    # Two solicit-code columns: No Phone Calls + Do not email. Never offered a call or an email, still askable by mail.
    x2 = donors["X0002"]
    assert (x2["do_not_call"], x2["do_not_email"], x2["do_not_mail"], x2["do_not_solicit"]) == (True, True, False, False)
    assert x2["phone"] is None and x2["has_phone"] is False
    assert donors["X0003"]["do_not_solicit"] is True and donors["X0003"]["constituent_type"] == "Individual"  # Board Member
    # Addresses and ZIP codes are dropped on reading.
    report = data.files[0]
    assert report["droppedColumns"] == ["CnAdrPrf_Addrline1", "CnAdrPrf_ZIP"]
    assert "CnAdrPrf_ZIP" not in str(data.donors) and "Invented Way" not in str(data.donors)
    gifts = {g["gift_id"]: g for g in data.gifts}
    assert gifts["XG03"]["kind"] == "one_time" and gifts["XG03"]["method"] == "stock"
    assert gifts["XG04"]["kind"] == "pledge" and gifts["XG04"]["counts_as_money"] is False
    assert gifts["XG05"]["kind"] == "one_time"  # Pay-Cash on the pledge is money received
    assert gifts["XG02"]["acknowledged"] is False  # Not Acknowledged
    assert gifts["XG09"]["kind"] == "refund" and gifts["XG09"]["amount"] == -40  # ($40.00)
    assert gifts["XG11"]["kind"] == "in_kind" and gifts["XG11"]["counts_as_money"] is False
    assert "XG10" not in gifts  # dated 2062
    assert data.latest_gift_date == "2026-11-30"


def test_a_workbook_with_a_sheet_per_export_still_works():
    data = read_files([("all.xlsx", (TEST_FILES / "all-in-one-workbook.xlsx").read_bytes())], today=TODAY)
    assert [f["kind"] for f in data.files] == ["donors", "gifts", "contacts"]
    assert sum(g["amount"] for g in data.gifts if g["constituent_id"] == "T001") == 450
    crm = read_files([("crm.xlsx", (TEST_FILES / "crm-export" / "correct" / "All three in one workbook.xlsx").read_bytes())],
                     today=TODAY)
    assert (len(crm.donors), len(crm.gifts), len(crm.contacts)) == (40, 107, 15)


def test_crm_style_files_give_the_same_totals_as_the_clean_set():
    def load(folder):
        return read_files([(p.name, p.read_bytes()) for p in sorted(folder.glob("*.csv")) if "MISTAKES" not in p.name], today=TODAY)

    def totals(data):
        out = {}
        for g in data.gifts:
            out[g["constituent_id"]] = round(out.get(g["constituent_id"], 0) + g["amount"], 2)
        return out

    clean, crm = load(TEST_FILES / "correct"), load(TEST_FILES / "crm-export" / "correct")
    assert totals(crm) == totals(clean)
    assert {d["constituent_id"]: d["do_not_solicit"] for d in crm.donors} == {d["constituent_id"]: d["do_not_solicit"] for d in clean.donors}
    assert crm.warnings == [] and crm.unrecognised == {}
    # Action Category "Meeting" with Action Type "Warehouse Tour" is a tour.
    assert {c["contact_kind"] for c in crm.contacts} == {"call", "meeting", "tour", "mail"}


def test_crm_style_mistakes_are_handled():
    folder = TEST_FILES / "crm-export" / "incorrect"
    data = read_files([(p.name, p.read_bytes()) for p in sorted(folder.glob("*.csv")) if "MISTAKES" not in p.name], today=TODAY)
    donors = donors_by_id(data)
    assert donors["T0002"]["do_not_solicit"] is True  # "do not solicit " in lower case with a space
    assert donors["T0003"]["do_not_call"] is True and donors["T0003"]["do_not_solicit"] is False  # No Phone Calls
    assert donors["T0004"]["constituent_type"] == "Other" and data.unrecognised["constituent_type"] == {"Individaul": 1}
    assert "T0012" in donors and any(g["constituent_id"] == "T0012" for g in data.gifts)  # lower-case ID still matches
    assert donors["T0014"]["do_not_solicit"] is True
    text = " ".join(data.warnings)
    assert "1 refund was found" in text and "2062-12-01, in the future" in text and "2062-10-20, in the future" in text
    assert "1 gift ID appears twice with a different amount" in text


def test_the_old_separate_files_still_work_without_a_contact_log():
    base = TEST_FILES / "base"
    data = read_files([(n, (base / n).read_bytes()) for n in ("donors.csv", "gifts.csv")], today=TODAY)
    assert data.warnings == [] and len(data.gifts) == 9
    check = check_files(data)
    assert check["ok"] and check["cautions"] == []
    assert next(i for i in check["items"] if i["kind"] == "contacts")["needed"] == "optional"


# ---------------------------------------------------------------- headings

@pytest.mark.parametrize(("heading", "field"), [
    ("Constituent ID", "constituent_id"), ("Constit ID", "constituent_id"), ("ID", "constituent_id"),
    ("CnBio_ID", "constituent_id"), ("Lookup ID", "constituent_id"), ("Gift Date", "gift_date"), ("Date", "gift_date"),
    ("Gift Amount", "amount"), ("Amount", "amount"), ("Gf_Amount", "amount"), ("Gift Type", "gift_type"),
    ("Type", "gift_type"), ("Payment Method", "payment_method"), ("Pay method", "payment_method"),
    ("Gift Payment Method", "payment_method"), ("Fund Description", "fund"), ("Appeal ID", "appeal_code"),
    ("Name", "display_name"), ("Full Name", "display_name"), ("Sort Name", "display_name"), ("First Name", "first_name"),
    ("Last Name", "last_name"), ("Organization Name", "org_name"), ("Key Indicator", "key_indicator"),
    ("Preferred Phone", "phone"), ("Phone Number", "phone"), ("Email Address", "email"), ("Solicit Code(s)", "solicit_codes"),
    ("CnSolCd_1_02_Solicit_Code", "solicit_codes"), ("Acknowledge", "acknowledged"), ("Letter Code", "letter_code"),
    ("Acknowledge Date", "acknowledged_on"), ("Assigned Solicitor", "assigned_to"), ("  GIFT-DATE ", "gift_date"),
])
def test_headings_are_recognised_loosely(heading, field):
    assert field in columns.recognise([heading])


def test_a_related_persons_name_is_never_the_donors_name():
    assert "display_name" not in columns.recognise(["CnRelInd_1_01_Name"])
    assert columns.recognise(["CnPrSol_1_01_Name"]).keys() >= {"assigned_to"}


def test_every_heading_lives_in_one_table():
    """The headings table is the one place to add the food bank's real headings."""
    assert all(isinstance(v, list) and v for v in columns.HEADINGS.values())
    assert columns.REQUIRED_GIFT_FIELDS == ["constituent_id", "gift_date", "amount"]
    assert set(columns.REQUIRED_GIFT_FIELDS) <= columns.MAPPABLE_FIELDS


# ---------------------------------------------------------------- words in the cells

@pytest.mark.parametrize(("gift_type", "method", "kind"), [
    ("Cash", "", "one_time"), ("Gift", "", "one_time"), ("One-time", "Check", "one_time"), ("Check", "", "one_time"),
    ("Credit Card", "", "one_time"), ("Recurring", "Recurring card", "recurring"), ("Monthly", "", "recurring"),
    ("Sustainer", "", "recurring"), ("Recurring Gift Pay-Cash", "", "recurring"), ("Pay-Cash", "", "one_time"),
    ("MG Pay-Cash", "", "one_time"), ("Pledge", "", "pledge"), ("MG Pledge", "", "pledge"), ("Recurring Gift", "", "pledge"),
    ("Stock/Property", "", "one_time"), ("Gift-in-Kind", "", "in_kind"), ("In kind", "", "in_kind"),
    ("In-kind food drive: 1074 lb", "In-kind", "in_kind"), ("Event registration", "", "event"), ("Sponsorship", "", "sponsorship"),
    ("Grant", "", "grant"), ("Matching Gift", "", "one_time"), ("Write Off", "", "write_off"), ("", "", "one_time"),
    ("", "In-kind", "in_kind"), ("Other", "", "other"),
])
def test_gift_kinds_are_read_loosely(gift_type, method, kind):
    assert vocab.gift_kind(gift_type, method, 10.0) == (kind, True)


def test_unknown_gift_words_are_counted_and_reported():
    rows = "".join(f"U{i},Donor {i},Individual,,U-G{i},2026-01-0{i % 9 + 1},25,Tribute,Check\n" for i in range(12))
    rows += "U99,Donor 99,Individual,,U-G99,2026-01-05,25,Cash,Crypto\n"
    data = read(("g.csv", "constituent_id,display_name,constituent_type,solicit_codes,gift_id,gift_date,amount,gift_type,payment_method\n" + rows))
    assert data.unrecognised == {"gift_type": {"Tribute": 12}, "payment_method": {"Crypto": 1}}
    assert "12 gifts have the type 'Tribute', which this tool does not know. They are counted as ordinary gifts." in data.warnings
    assert "1 gift has the payment method 'Crypto', which this tool does not know. It is still counted." in data.warnings
    tribute = [g for g in data.gifts if g["gift_type"] == "Tribute"]
    assert len(tribute) == 12 and all(g["kind"] == "other" and g["counts_as_money"] for g in tribute)


@pytest.mark.parametrize(("contact_type", "action_type", "kind"), [
    ("Phone call", "", "call"), ("Call", "", "call"), ("Phone", "", "call"), ("Telephone call", "", "call"),
    ("Meeting", "", "meeting"), ("Visit", "", "meeting"), ("Lunch", "", "meeting"), ("Coffee", "", "meeting"),
    ("Warehouse tour", "", "tour"), ("Meeting", "Warehouse Tour", "tour"), ("Email", "", "email"), ("E-mail", "", "email"),
    ("Letter", "", "mail"), ("Thank-you card", "", "mail"), ("Mailing", "", "mail"), ("Event conversation", "", "event"),
    ("Failed-card follow-up", "", "call"), ("Task", "", "other"),
])
def test_contact_kinds_are_read_loosely(contact_type, action_type, kind):
    assert vocab.contact_kind(contact_type, action_type) == (kind, True)


@pytest.mark.parametrize(("outcome", "kind", "reached"), [
    ("No answer", "call", False), ("Left voicemail", "call", False), ("Bounced", "email", False), ("No reply", "email", False),
    ("Good conversation", "call", True), ("Spoke", "call", True), ("Sent", "mail", None), ("", "call", None),
    ("", "meeting", True),
])
def test_reached_is_read_from_the_outcome(outcome, kind, reached):
    assert vocab.reached(outcome, kind) is reached


def test_contact_rows_carry_kind_and_reached_and_keep_the_original_words():
    donors = "constituent_id,display_name,constituent_type,do_not_solicit\nK1,Kay Invented,Individual,no\n"
    contacts = ("Constituent ID,Action Date,Action Category,Action Type,Action Status\n"
                "K1,2026-05-01,Phone Call,Stewardship,No answer\nK1,2026-05-02,Smoke signal,,Sent\n")
    data = read(("d.csv", donors), ("a.csv", contacts))
    first, second = data.contacts
    assert (first["contact_type"], first["contact_kind"], first["reached"]) == ("Phone Call", "call", False)
    assert second["contact_kind"] == "other" and data.unrecognised == {"contact_type": {"Smoke signal": 1}}
    assert any(w.startswith("1 contact has the type 'Smoke signal'") for w in data.warnings)


def test_an_unknown_type_holding_a_note_is_not_repeated_on_screen():
    donors = "constituent_id,display_name,constituent_type,do_not_solicit\nK1,Kay Invented,Individual,no\n"
    contacts = "date,constituent_id,contact_type,outcome\n2026-05-01,K1,Kay Invented 936-555-0199,Sent\n"
    data = read(("d.csv", donors), ("c.csv", contacts))
    assert data.unrecognised == {"contact_type": {"(a note, not a type)": 1}}
    assert "555" not in " ".join(data.warnings)


def test_solicit_codes_blank_means_fine_to_ask_but_a_blank_do_not_solicit_flag_does_not():
    codes = read(("d.csv", "Constituent ID,Name,Solicit Codes,Deceased\nS1,A,,No\nS2,B,No mail; No email,\nS3,C,,Yes\nS4,D,Board only,\n"))
    d = donors_by_id(codes)
    assert d["S1"]["do_not_solicit"] is False
    assert (d["S2"]["do_not_mail"], d["S2"]["do_not_email"], d["S2"]["do_not_solicit"]) == (True, True, False)
    assert d["S3"]["do_not_solicit"] is True  # deceased
    assert d["S4"]["do_not_solicit"] is False and codes.unrecognised == {"solicit_code": {"Board only": 1}}
    flag = read(("d.csv", "constituent_id,display_name,constituent_type,do_not_solicit\nS1,A,Individual,\n"))
    assert flag.donors[0]["do_not_solicit"] is True  # the event's yes/no column: blank means do not ask


def test_no_solicit_column_is_said_once_plainly():
    data = read(("g.csv", "Constituent ID,Name,Gift Date,Gift Amount\nN1,Ann,2026-01-01,10\nN1,Ann,2026-02-01,10\n"))
    assert len(data.donors) == 1 and data.donors[0]["do_not_solicit"] is False
    assert sum("solicit-code column" in w for w in data.warnings) == 1


def test_no_acknowledged_column_is_said_once_and_is_not_required():
    data = read(("g1.csv", "Constituent ID,Name,Solicit Codes,Gift Date,Gift Amount\nA1,Ann,,2026-01-01,10\n"),
                ("g2.csv", "Constituent ID,Name,Solicit Codes,Gift Date,Gift Amount\nA2,Bo,,2026-01-02,10\n"))
    assert len(data.gifts) == 2 and all(g["acknowledged"] is True for g in data.gifts)
    assert sum("Thank first needs that column" in w for w in data.warnings) == 1


def test_key_indicator_and_a_misspelled_type():
    data = read(("d.csv", "Constituent ID,Name,Key Indicator,Constituent Code,Solicit Codes\nP1,Pat,I,Individaul,\nP2,Acme Invented,O,,\nP3,Church Invented,O,Church/Civic Organization,\n"))
    d = donors_by_id(data)
    assert (d["P1"]["constituent_type"], d["P1"]["kind"]) == ("Other", "person")
    assert (d["P2"]["constituent_type"], d["P2"]["kind"]) == ("Other", "organization")
    assert (d["P3"]["constituent_type"], d["P3"]["kind"]) == ("Faith or civic group", "organization")
    assert "1 donor has the type 'Individaul', which this tool does not know. They are shown as 'Other'." in data.warnings


# ---------------------------------------------------------------- messy data

HEAD = "Constituent ID,Name,Solicit Codes,Gift ID,Gift Date,Gift Amount,Gift Type,Fund,Acknowledge\n"


def test_refunds_are_kept_negative_and_said():
    data = read(("g.csv", HEAD + "R1,Ray,,RG1,2026-01-05,500,Cash,General,Yes\nR1,Ray,,RG2,2026-01-20,-50,Cash,General,Yes\n"
                 "R1,Ray,,RG3,2026-02-01,($25.00),Cash,General,Yes\nR1,Ray,,RG4,2026-02-02,30,Refund,General,Yes\n"))
    kinds = {g["gift_id"]: (g["kind"], g["amount"]) for g in data.gifts}
    assert kinds == {"RG1": ("one_time", 500), "RG2": ("refund", -50), "RG3": ("refund", -25), "RG4": ("refund", -30)}
    assert cash_total(data, "R1") == 395
    assert "3 refunds were found." in " ".join(data.warnings)
    assert data.latest_gift_date == "2026-01-05"  # a refund is never the latest gift


def test_windows_1252_text_is_decoded_and_said():
    text = "Constituent ID,Name,Solicit Codes\nW1,José Núñez,\n".encode("cp1252")
    data = read_files([("d.csv", text)], today=TODAY)
    assert data.donors[0]["display_name"] == "José Núñez"
    assert any("older Windows format" in w for w in data.warnings)


@pytest.mark.parametrize(("text", "iso"), [
    ("2025-12-10", "2025-12-10"), ("2025-12-10 00:00:00", "2025-12-10"), ("12/10/2025", "2025-12-10"),
    ("12/10/25", "2025-12-10"), ("1/2/49", "2049-01-02"), ("1/2/50", "1950-01-02"), ("10-Dec-2025", "2025-12-10"),
    ("10-Dec-25", "2025-12-10"), ("Dec 10, 2025", "2025-12-10"), ("45000", None), ("77001", None), ("2/30/2025", None),
    ("", None), ("soon", None),
])
def test_dates(text, iso):
    assert to_iso_date(text) == iso


def test_an_excel_day_number_is_a_date_only_when_asked():
    assert to_iso_date("45000", day_numbers=True) == "2023-03-15"
    assert to_iso_date("45000") is None


@pytest.mark.parametrize(("text", "number"), [("$1,250.00", 1250), ("(100.00)", -100), ("($100.00)", -100),
                                              ("100.00-", -100), ("-$50", -50), ("USD 20", 20), ("abc", None), ("", None)])
def test_amounts(text, number):
    assert to_number(text) == number


def test_real_excel_date_cells_and_numbers():
    from openpyxl import Workbook

    book = Workbook()
    sheet = book.active
    sheet.append(["Gift export"])  # a title row
    sheet.append([])
    sheet.append(["Constituent ID", "Name", "Solicit Codes", "Gift Date", "Gift Amount"])
    sheet.append(["E1", "Eve Invented", None, datetime(2026, 4, 3), 125.5])
    sheet.append(["E1", "Eve Invented", None, 45000, 10])  # a date cell that lost its format
    out = io.BytesIO()
    book.save(out)
    data = read_files([("export.xlsx", out.getvalue())], today=TODAY)
    assert [(g["gift_date"], g["amount"]) for g in data.gifts] == [("2026-04-03", 125.5), ("2023-03-15", 10)]


def test_future_gift_is_left_out_and_said():
    data = read(("g.csv", HEAD + "F1,Fay,,FG1,2026-12-01,10,Cash,General,Yes\nF1,Fay,,FG2,12/1/2062,10,Cash,General,Yes\n"))
    assert [g["gift_id"] for g in data.gifts] == ["FG1"] and data.latest_gift_date == "2026-12-01"
    assert "1 gift is dated 2062-12-01, in the future; it was left out. Check the export." in data.warnings


def test_duplicates_and_split_gifts():
    rows = ("D1,Dee,,DG1,2026-01-05,100,Cash,General,Yes\n"
            "D1,Dee,,DG1,2026-01-05,100,Cash,General,Yes\n"  # the same row twice
            "D1,Dee,,DG2,2026-02-05,60,Cash,General,Yes\nD1,Dee,,DG2,2026-02-05,40,Cash,Backpack program,Yes\n"  # one gift split over two funds
            "D1,Dee,,DG3,2026-03-05,70,Cash,General,Yes\nD1,Dee,,DG3,2026-03-05,700,Cash,General,Yes\n")  # same ID, amounts disagree
    data = read(("g.csv", HEAD + rows))
    assert sorted((g["gift_id"], g["amount"]) for g in data.gifts) == [("DG1", 100), ("DG2", 40), ("DG2", 60), ("DG3", 70)]
    text = " ".join(data.warnings)
    assert "2 gift or contact row(s) appeared more than once" in text and "1 gift ID appears twice with a different amount" in text


def test_semicolon_and_tab_separated_exports():
    for sep in (";", "\t"):
        data = read(("g.txt", HEAD.replace(",", sep) + sep.join(["T1", "Tia", "", "TG1", "2026-01-05", "10", "Cash", "General", "Yes"]) + "\n"))
        assert len(data.gifts) == 1 and data.donors[0]["display_name"] == "Tia"


# ---------------------------------------------------------------- "which column is which?"

ODD = "Donor Ref,Who,When Received,How Much,What For\nM1,Mo Invented,2026-01-05,$25.00,Pantry\nM1,Mo Invented,2026-02-05,$30.00,Pantry\n"


def test_unknown_headings_become_a_question_not_a_dead_end():
    data = read(("odd.csv", ODD))
    assert data.gifts == []
    [question] = data.column_questions
    assert question["fileName"] == "odd.csv"
    assert question["headings"] == ["Donor Ref", "Who", "When Received", "How Much", "What For"]
    assert question["sampleRows"] == [["M1", "Mo Invented", "2026-01-05", "$25.00", "Pantry"],
                                      ["M1", "Mo Invented", "2026-02-05", "$30.00", "Pantry"]]
    assert question["missing"] == ["constituent_id", "gift_date", "amount"]
    assert question["guesses"] == {"constituent_id": "Donor Ref", "gift_date": "When Received", "amount": "How Much"}
    assert question["signature"] == column_map.signature(question["headings"])


def test_a_gift_file_missing_one_column_asks_for_it():
    text = "Constituent ID,Name,Solicit Codes,Gift Date,Value\nV1,Val,,2026-01-05,$25.00\n"
    data = read(("g.csv", text))
    [question] = data.column_questions
    assert question["missing"] == ["amount"] and question["guesses"]["amount"] == "Value"
    assert question["guesses"]["gift_date"] == "Gift Date"
    assert any("could not find the gift amount column" in w for w in data.warnings)


def test_a_saved_answer_is_used_before_recognition(tmp_path, monkeypatch):
    path = tmp_path / "column-map.json"
    for fn in (column_map.load, column_map.remember, column_map.forget):
        monkeypatch.setattr(fn, "__defaults__", (path,))
    question = read(("odd.csv", ODD)).column_questions[0]
    answer = {"constituent_id": "Donor Ref", "gift_date": "When Received", "amount": "How Much", "display_name": "Who"}
    saved = column_map.remember(question["signature"], answer)
    assert column_map.load() == saved == {question["signature"]: answer}
    data = read(("odd.csv", ODD), maps=column_map.load())
    assert data.column_questions == [] and [g["amount"] for g in data.gifts] == [25, 30]
    assert data.donors[0]["display_name"] == "Mo Invented"
    # The same export next month, columns in another order and spaced differently: the saved answer still fits.
    moved = "how much,donor ref,What For,When  Received,Who\n$40.00,M1,Pantry,2026-03-05,Mo Invented\n"
    assert [g["amount"] for g in read(("odd2.csv", moved), maps=column_map.load()).gifts] == [40]
    assert column_map.forget(question["signature"]) == {} and column_map.load() == {}


def test_apply_column_map_is_pure():
    header = ["Donor Ref", "When Received", "How Much"]
    maps = {column_map.signature(header): {"constituent_id": "Donor Ref", "amount": "How Much"}}
    assert column_map.apply_column_map(header, maps) == {"constituent_id": 0, "amount": 2}
    assert column_map.apply_column_map(["Something else"], maps) is None
    assert column_map.apply_column_map(header, {}) is None


@pytest.mark.parametrize("bad", [
    {"not_a_field": "Donor Ref"},  # a field the tool does not read
    {"amount": "No Such Column"},  # a heading the export does not have
    {"amount": "How Much", "gift_date": "How Much"},  # one column chosen twice
    {"amount": "x" * 300},
    {},
    ["amount"],
])
def test_a_bad_answer_is_refused_and_saves_nothing(tmp_path, bad):
    path = tmp_path / "column-map.json"
    sig = column_map.signature(["Donor Ref", "When Received", "How Much"])
    with pytest.raises(column_map.BadColumnMap):
        column_map.remember(sig, bad, path)
    assert not path.exists() and column_map.load(path) == {}
    with pytest.raises(column_map.BadColumnMap):
        column_map.remember("x" * 9000, {"amount": "How Much"}, path)


def test_a_damaged_saved_file_reads_as_nothing_saved(tmp_path):
    path = tmp_path / "column-map.json"
    path.write_text("{not json", encoding="utf-8")
    assert column_map.load(path) == {}
    path.write_text('{"a|b": {"amount": "Not In Signature"}}', encoding="utf-8")
    assert column_map.load(path) == {}


def test_the_store_keeps_at_most_its_limit(tmp_path, monkeypatch):
    path = tmp_path / "column-map.json"
    monkeypatch.setattr(column_map, "MAX_EXPORTS", 3)
    for n in range(5):
        column_map.remember(f"amount|col{n}", {"amount": "amount"}, path)
    assert list(column_map.load(path)) == ["amount|col2", "amount|col3", "amount|col4"]
