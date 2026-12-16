"""The three files the Export menu offers. Pure: lists and activities in, file bytes out.

  1. This week's list             has names   for staff
  2. Activities for Raiser's Edge has names   staff upload it with their Omatic add-on
  3. File for Claude              NO names    for staff who want Claude to draft cards or a summary.
                                              It keeps the donor ID and the real giving values: the food bank's
                                              rule is "work on donor IDs and giving patterns".

The two staff files come as CSV or Excel (.xlsx). The file for Claude is always CSV.
"""

from __future__ import annotations

import csv
import io
import json
import math
import re
from pathlib import Path

CSV_TYPE = "text/csv; charset=utf-8"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_FORMULA_START = re.compile(r"^[=+\-@\t\r\n]")
_PLAIN_NUMBER = re.compile(r"^-?\d+(\.\d+)?$")


def _guard(value) -> str:
    """A cell that starts with = + - @ can run as a formula in Excel. A leading apostrophe makes it plain text."""
    text = "" if value is None else "yes" if value is True else "no" if value is False else str(value)
    if text and _FORMULA_START.match(text) and not _PLAIN_NUMBER.match(text):
        return "'" + text
    return text


def to_csv(header: list[str], rows: list[list]) -> bytes:
    out = io.StringIO(newline="")
    writer = csv.writer(out, quoting=csv.QUOTE_ALL, lineterminator="\r\n")
    writer.writerow(header)
    for row in rows:
        writer.writerow([_guard(c) for c in row])
    return out.getvalue().encode("utf-8")


def to_xlsx(header: list[str], rows: list[list], sheet_name: str) -> bytes:
    """Every cell is written as text or a number, never as a formula, so nothing in the file can run."""
    from openpyxl import Workbook
    from openpyxl.cell.cell import TYPE_STRING

    book = Workbook()
    sheet = book.active
    sheet.title = sheet_name[:31]
    sheet.append(header)
    for row in rows:
        sheet.append(["" if c is None else ("yes" if c else "no") if isinstance(c, bool) else c for c in row])
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            if isinstance(cell.value, str):
                cell.data_type = TYPE_STRING  # "=..." stays text
    for i, name in enumerate(header, start=1):
        width = max([len(name)] + [len(str(r[i - 1])) for r in rows[:50] if r[i - 1] is not None]) + 2
        sheet.column_dimensions[sheet.cell(row=1, column=i).column_letter].width = min(60, width)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def _file(name: str, header: list[str], rows: list[list], fmt: str, sheet: str) -> dict:
    if fmt == "xlsx":
        return {"fileName": name + ".xlsx", "mediaType": XLSX_TYPE, "content": to_xlsx(header, rows, sheet), "hasNames": True}
    return {"fileName": name + ".csv", "mediaType": CSV_TYPE, "content": to_csv(header, rows), "hasNames": True}


def amount_band(amount: float | None) -> str:
    """Dollar amounts go to Claude as bands, never exact."""
    if not amount or amount <= 0:
        return "none"
    for limit, label in ((100, "under $100"), (250, "$100 to $249"), (500, "$250 to $499"), (1000, "$500 to $999"),
                         (5000, "$1,000 to $4,999"), (10000, "$5,000 to $9,999")):
        if amount < limit:
            return label
    return "$10,000 or more"


def score_band(score: int | None) -> str:
    if score is None:
        return ""
    low = min(90, score // 10 * 10)
    return f"{low} to {low + 10}"


def claude_codes(lists: dict) -> dict[str, str]:
    """'Donor 001', 'Donor 002'... by place in this export, so the code says nothing about who they are."""
    codes: dict[str, str] = {}
    for cid in ([t["constituent_id"] for t in lists["thankFirst"]] + [r["constituent_id"] for r in lists["all"]]
                + [r["constituent_id"] for r in lists.get("gaveThisYear", [])]):
        codes.setdefault(cid, f"Donor {len(codes) + 1:03d}")
    return codes


def _listed(lists: dict) -> list[tuple[str, dict]]:
    # Every donor on the board, not a short list: the whole To contact column in its order, then the Director's
    # donors, then donors who gave this year. Ranks run 1, 2, 3... within each list, as on screen.
    directors = {r["constituent_id"] for r in lists["forDirector"]}
    to_contact = [r for r in lists["all"] if r["constituent_id"] not in directors]
    return ([("To contact", {**r, "rank": i + 1}) for i, r in enumerate(to_contact)] + [("For the Director", r) for r in lists["forDirector"]]
            + [("Gave this year", r) for r in lists.get("gaveThisYear", [])])


def this_week_file(lists: dict, fmt: str = "csv", codes: dict[str, str] | None = None) -> dict:
    codes = codes or claude_codes(lists)
    header = ["list", "rank", "constituent_id", "display_name", "donor_type", "next_step", "reason", "priority", "likelihood", "size",
              "yearly_value", "chance_of_giving_within_12_months_pct", "similar_donors_last_year", "likely_gift", "expected_value",
              "suggested_ask_low", "suggested_ask_high", "suggested_ask_basis", "check_status", "last_gift_date", "last_gift_amount",
              "last_contact_date", "last_contact_type", "code_in_file_for_claude",
              # Left blank for the person working the list: nothing goes out until someone decides.
              "decision", "decided_by", "contacted_on", "outcome", "notes"]
    blank = [""] * 5
    rows = []
    for i, t in enumerate(lists["thankFirst"]):
        rows.append(["Thank first", i + 1, t["constituent_id"], t["display_name"], t["constituent_type"], t["nextStep"], t["reason"],
                     "", "", "", "", "", "", "", "", "", "", "", "", t["gift_date"], t["amount"], "", "", codes.get(t["constituent_id"], "")] + blank)
    for name, r in _listed(lists):
        chance, ask = r.get("chance"), r.get("suggestedAsk")
        rows.append([name, r["rank"], r["constituent_id"], r["display_name"], r["constituent_type"], r["nextStep"], r["reason"],
                     r["priority"], r.get("likelihood", ""), r.get("size", ""), r["yearlyValue"],
                     chance["percent"] if chance else "", chance["similarCount"] if chance else "", r.get("likelyGift") or "",
                     r["expectedValue"] or "", ask["low"] if ask else "", ask["high"] if ask else "", ask["basis"] if ask else "",
                     "check status" if r["checkStatus"] else "", r["lastGiftDate"] or "", r["lastGiftAmount"] or "",
                     r["lastContactDate"] or "", r["lastContactType"] or "", codes.get(r["constituent_id"], "")] + blank)
    return _file(f"donors-to-contact-{lists['asOf']}-CONTAINS-NAMES", header, rows, fmt, "Donors to contact")


CHANNEL_LABEL = {"called": "Phone call", "emailed": "Email", "mailed": "Card or letter"}
RESULT_LABEL = {"no_answer": "No answer", "left_voicemail": "Left voicemail", "spoke": "Spoke"}


def activities_file(activities: list[dict], donors: list[dict], as_of: str, fmt: str = "csv") -> dict:
    """Every logged activity, with names, for staff to upload to Raiser's Edge themselves. The tool never writes to Raiser's Edge."""
    names = {d["constituent_id"]: d["display_name"] for d in donors}
    header = ["constituent_id", "display_name", "action_date", "action_type", "action_result", "pipeline_step", "notes"]
    rows = [[a["constituent_id"], names.get(a["constituent_id"], ""), a["date"], CHANNEL_LABEL.get(a.get("channel") or "", "Moved step"),
             RESULT_LABEL.get(a.get("result") or "", ""), a["step"], a.get("notes", "")]
            for a in sorted(activities, key=lambda a: (a["date"], a["id"]))]
    return _file(f"activities-for-raisers-edge-{as_of}-CONTAINS-NAMES", header, rows, fmt, "Activities")


# ------------------------------------------------------------------------------------------- the file for Claude
#
# The rule: nothing a person typed can reach this file. Every cell goes through claude_cell(), which lets out only
# a number, an ISO date, a code the tool made, or words from claude_vocabulary.json (shared with the browser's
# builder in src/lib/data/exports.ts, so the two cannot drift). Input text is mapped to one of the tool's own
# categories, or dropped; it is never copied. check_claude_rows() then checks the built rows a second time.

VOCAB = json.loads((Path(__file__).resolve().parent / "claude_vocabulary.json").read_text(encoding="utf-8"))

# The only columns that may go to Claude. Adding one here is a privacy decision, not a formatting one.
# The food bank's rule: names, addresses and contact details stay out; "work on donor IDs and giving patterns".
CLAUDE_COLUMNS = ["constituent_id", "list", "rank", "donor_kind", "situation", "next_step", "reason", "priority", "likelihood", "size",
                  "yearly_value", "likely_gift", "suggested_ask_low", "suggested_ask_high", "chance_of_giving_within_12_months_pct",
                  "similar_donors_last_year", "expected_value", "years_given_in_a_row", "last_gift_date", "last_gift_amount",
                  "last_contact_date", "last_contact_type", "connections", "check_status"]
# The stricter version: a random code in place of the ID, and bands in place of exact values and dates.
CLAUDE_COLUMNS_DEIDENTIFIED = ["donor_code", "list", "rank", "donor_kind", "situation", "next_step", "priority_band", "likelihood_band",
                               "size_band", "yearly_value_band", "likely_gift_band", "chance_of_giving_within_12_months_pct",
                               "years_given_in_a_row", "connections", "check_status"]
# What each column may hold. A column missing here cannot be written.
_KIND = {
    "constituent_id": "id", "donor_code": "code", "list": "list", "donor_kind": "donorKind", "situation": "situation",
    "next_step": "nextStep", "reason": "reason", "last_contact_type": "contact_type", "connections": "connections",
    "check_status": "checkStatus", "last_gift_date": "date", "last_contact_date": "date",
    **{c: "number" for c in ("rank", "priority", "likelihood", "size", "yearly_value", "likely_gift", "suggested_ask_low",
                             "suggested_ask_high", "chance_of_giving_within_12_months_pct", "similar_donors_last_year", "expected_value",
                             "years_given_in_a_row", "last_gift_amount")},
    **{c: "band" for c in ("priority_band", "likelihood_band", "size_band", "yearly_value_band", "likely_gift_band")},
}
SITUATION_LABEL = {
    "card_failed": "Monthly card failed",
    "lapsed_two_years": "Gave the last two fiscal years, nothing yet this year",
    "lapsed_one_year": "Gave last fiscal year only, nothing yet this year",
    "first_gift_this_season": "First gift this season",
    "gave_this_year": "Gave this fiscal year; could be asked again",
    "lapsed_longer": "Gave before, but not in the last two fiscal years",
    # On the list only because a promise's follow-up date has come (they had no other reason to be listed).
    "promised": "Said they would give; no gift yet",
}
_WORD = re.compile(r"[a-z]+(?:['-][a-z]+)*")


def _template(text: str) -> str:
    """'Came to {count} events' -> a regex: the words exactly, each {slot} only digits, dollars, dates or a month."""
    parts = re.split(r"\{(\w+)\}", text)
    return "".join(re.escape(p) if i % 2 == 0 else "(?:" + VOCAB["placeholders"][p] + ")" for i, p in enumerate(parts))


def _template_words(text: str) -> set[str]:
    return set(_WORD.findall(re.sub(r"\{\w+\}", " ", text).lower()))


_CONNECTION = re.compile("^(?:" + "|".join(_template(t) for t in VOCAB["connectionTemplates"]) + ")$")
_REASON_UNIT = re.compile("(?:" + "|".join([_template(t) for t in VOCAB["reasonTemplates"]]
                                            + [_template(t) + r"\." for t in VOCAB["connectionTemplates"]]) + ")(?: |$)")
_DATE_IN_TEXT = re.compile(_template(VOCAB["dateInText"]))
_SHAPE = {name: re.compile(pattern) for name, pattern in VOCAB["shapes"].items()}
_FIXED = {"list": set(VOCAB["lists"]), "donorKind": set(VOCAB["donorKinds"]), "nextStep": set(VOCAB["nextSteps"]),
          "situation": set(VOCAB["situations"]), "checkStatus": set(VOCAB["checkStatus"]), "band": set(VOCAB["bands"])}
# Every word the tool itself can write in a text cell. The last check refuses any other word.
VOCABULARY_WORDS = (set().union(*(_template_words(t) for key in ("connectionTemplates", "reasonTemplates")
                                  for t in VOCAB[key]))
                    | {w for key in ("lists", "donorKinds", "nextSteps", "situations", "checkStatus", "contactTypes", "bands")
                       for v in VOCAB[key] for w in _WORD.findall(v.lower())}
                    | set(_WORD.findall(VOCAB["placeholders"]["date"].lower() + " " + VOCAB["placeholders"]["month"].lower())))


def _reason_text(text: str) -> str:
    """Keeps the reason's sentences while each is one of the tool's own; stops at the first that is not."""
    kept, at = [], 0
    while at < len(text):
        match = _REASON_UNIT.match(text, at)
        if not match:
            break
        kept.append(match.group(0).strip())
        at = match.end()
    return " ".join(kept)


def claude_cell(kind: str, value, strip_dates: bool = False) -> str | int | float:
    """The one gate every cell of the file for Claude passes through. Returns the value only if it is the tool's own."""
    if kind == "contact_type":
        if value is None or not str(value).strip():
            return ""
        typed = " ".join(str(value).split()).lower()
        return VOCAB["contactTypeMap"].get(typed, "other")
    if kind == "connections":
        labels = [label for label in (value or []) if isinstance(label, str)]
        labels = [_DATE_IN_TEXT.sub("", label) if strip_dates else label for label in labels]
        return "; ".join(label for label in labels if _CONNECTION.match(label))
    if value is None or value == "":
        return ""
    if kind == "number":
        ok = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
        return value if ok else ""
    if not isinstance(value, str):
        return ""
    if kind == "date":
        return value if _SHAPE["isoDate"].fullmatch(value) else ""
    if kind == "id":
        return value if _SHAPE["donorId"].fullmatch(value) or _SHAPE["donorCode"].fullmatch(value) else ""
    if kind == "code":
        return value if _SHAPE["donorCode"].fullmatch(value) else ""
    if kind in _FIXED:
        return value if value in _FIXED[kind] else ""
    if kind == "reason":
        return _reason_text(value)
    return ""


# The tool writes only plain ASCII. Anything else (another script, look-alike letters, other digits) slips past the
# a-z word check below, so it is refused outright.
_NOT_ASCII = re.compile(r"[^\x20-\x7e]")
_EMAIL = re.compile(r"@")
_PHONE = re.compile(r"(?<!\d)(?:\(?\d{3}\)?[\s.\-]?)?\d{3}[\s.\-]\d{4}(?!\d)|(?<!\d)\d{10}(?!\d)")
_ZIP = re.compile(r"(?<![\d,.$])\d{5}(?:-\d{4})?(?![\d,])")
_STREET = re.compile(r"\b\d{1,6}\s+(?:[A-Za-z.']+\s+){0,3}(?:st|street|rd|road|ave|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|"
                     r"way|pkwy|parkway|hwy|highway|cir|circle|pl|place|trl|trail|box)\b\.?", re.I)


class NamesInClaudeFile(Exception):
    """Raised instead of returning a file for Claude that holds a name, contact details or typed text."""


def _input_strings(donors: list[dict], lists: dict | None) -> set[str]:
    """Text from the input files that is not the tool's own words: it must never show up in a text cell."""
    found: set[str] = set()

    def add(value):
        if isinstance(value, str):
            text = " ".join(value.split()).lower()
            pieces = [text] + [w for w in re.split(r"[^a-z0-9@.'-]+", text) if w]
            for piece in pieces:
                if len(piece) >= 4 and not set(_WORD.findall(piece)) <= VOCABULARY_WORDS:
                    found.add(piece)
        elif isinstance(value, (list, tuple)):
            for v in value:
                add(v)

    rows = list(donors)
    if lists:
        rows += list(lists.get("thankFirst", [])) + [r for _, r in _listed(lists)]
    for row in rows:
        for key, value in row.items():
            # The tool's own sentences are skipped (talkingPoints and nextStepDetail too: any export words in them,
            # such as an event's name, are already taken from the donor rows above).
            if key not in ("factors", "reason", "nextStep", "kind", "situation", "categories", "talkingPoints", "nextStepDetail"):
                add(value)
    return found


def check_claude_rows(header: list[str], rows: list[list], donors: list[dict], full: bool = True, lists: dict | None = None) -> None:
    """The last check, after every cell has passed claude_cell(). Refuses the file, naming the column, never the value."""
    def refuse(column: str, what: str):
        raise NamesInClaudeFile(f"The file for Claude was not built: the {column} column held {what}. Nothing was saved.")

    typed = sorted(_input_strings(donors, lists), key=len, reverse=True)
    # Whole words only, so a surname such as "Mont" does not trip on "month".
    typed_re = re.compile(r"(?<![a-z0-9])(?:" + "|".join(map(re.escape, typed)) + r")(?![a-z0-9])") if typed else None
    for i, column in enumerate(header):
        kind = _KIND.get(column)
        if kind is None:
            refuse(column, "a column the tool does not allow")
        cells = ["" if r[i] is None else str(r[i]) for r in rows]
        for cell in cells:
            if _NOT_ASCII.search(cell):
                refuse(column, "a character the tool does not write")
            if _EMAIL.search(cell):
                refuse(column, "an email address")
            if _PHONE.search(cell):
                refuse(column, "a phone number")
            if kind in ("number", "date", "id", "code"):
                continue
            if _ZIP.search(cell):
                refuse(column, "a ZIP code")
            if _STREET.search(cell):
                refuse(column, "a street address")
            if not set(_WORD.findall(cell.lower())) <= VOCABULARY_WORDS:
                refuse(column, "text the tool did not write")
        if kind in ("number", "date", "id", "code"):
            continue
        blob = "\n".join(" ".join(c.split()).lower() for c in cells)
        if typed_re and typed_re.search(blob):
            refuse(column, "text the tool did not write")
    content = "\n".join(" ".join(str(c).split()).lower() for r in rows for c in r)
    for d in donors:
        name = " ".join((d.get("display_name") or "").split()).lower()
        if len(name) >= 3 and name in content:
            raise NamesInClaudeFile("The file for Claude was not built: a donor name was found in it. Nothing was saved.")
        if not full and d.get("constituent_id") and d["constituent_id"].lower() in content:
            raise NamesInClaudeFile("The file for Claude was not built: a donor ID was found in it. Nothing was saved.")


def file_for_claude(lists: dict, donors: list[dict], detail: str = "full", codes: dict[str, str] | None = None) -> dict:
    """The file staff can give to Claude. Never names, addresses, contact details, ZIP codes or anything a person typed.

    detail="full" (default): the donor ID and the real values: scores, amounts, dates, the reason line.
    detail="deidentified":   a random code in place of the ID, and bands in place of exact values and dates.

    Every cell passes claude_cell(). As a last check, check_claude_rows() refuses to build if anything else got in.
    """
    full = detail != "deidentified"
    codes = codes or claude_codes(lists)
    factors = lambda r: [f["label"] for f in r["factors"] if f["group"] != "capacity"]  # noqa: E731  (capacity notes describe property)

    def an_id(cid: str) -> str:
        # Full mode sends the donor ID, but only if it is shaped like one. An email or a name used as an ID never goes out.
        return cid if isinstance(cid, str) and _SHAPE["donorId"].fullmatch(cid) else codes.get(cid, "")

    raw = []
    if full:
        for i, t in enumerate(lists["thankFirst"]):
            raw.append([an_id(t["constituent_id"]), "Thank first", i + 1, "", "Thank only: do not ask for money" if t["thankOnly"] else "Gift not thanked yet",
                        t["nextStep"], t["reason"], "", "", "", "", "", "", "", "", "", "", "", t["gift_date"], t["amount"], "", "", [], ""])
        for name, r in _listed(lists):
            chance, ask = r.get("chance"), r.get("suggestedAsk")
            raw.append([an_id(r["constituent_id"]), name, r["rank"], r["kind"], SITUATION_LABEL.get(r["situation"]), r["nextStep"], r["reason"],
                        r["priority"], r.get("likelihood"), r.get("size"), r["yearlyValue"], r.get("likelyGift") or None,
                        ask["low"] if ask else None, ask["high"] if ask else None, chance["percent"] if chance else None,
                        chance["similarCount"] if chance else None, r["expectedValue"] or None, r["yearsInARow"], r["lastGiftDate"],
                        r["lastGiftAmount"], r["lastContactDate"], r["lastContactType"], factors(r),
                        "check status" if r["checkStatus"] else ""])
        header = CLAUDE_COLUMNS
    else:
        for i, t in enumerate(lists["thankFirst"]):
            raw.append([codes.get(t["constituent_id"], ""), "Thank first", i + 1, "",
                        "Thank only: do not ask for money" if t["thankOnly"] else "Gift not thanked yet", t["nextStep"], "", "", "", "",
                        "food drive" if t["in_kind_pounds"] is not None else amount_band(t["amount"]), "", "", [], ""])
        for name, r in _listed(lists):
            raw.append([codes.get(r["constituent_id"], ""), name, r["rank"], r["kind"], SITUATION_LABEL.get(r["situation"]), r["nextStep"],
                        score_band(int(r["priority"])), score_band(r.get("likelihood")), score_band(r.get("size")), amount_band(r["yearlyValue"]),
                        amount_band(r.get("likelyGift")), r["chance"]["percent"] if r.get("chance") else None, r["yearsInARow"],
                        factors(r), "check status" if r["checkStatus"] else ""])
        header = CLAUDE_COLUMNS_DEIDENTIFIED
    rows = [[claude_cell(_KIND[column], value, strip_dates=not full) for column, value in zip(header, row)] for row in raw]
    check_claude_rows(header, rows, donors, full, lists)
    suffix = "no-names" if full else "no-names-no-ids"
    return {"fileName": f"for-claude-{lists['asOf']}-{suffix}.csv", "mediaType": CSV_TYPE, "content": to_csv(header, rows), "hasNames": False}
