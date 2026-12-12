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
import re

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
              "yearly_value", "chance_of_giving_by_june_pct", "similar_donors_last_year", "likely_gift", "expected_value",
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


# The only columns that may go to Claude. Adding one here is a privacy decision, not a formatting one.
# The food bank's rule: names, addresses and contact details stay out; "work on donor IDs and giving patterns".
CLAUDE_COLUMNS = ["constituent_id", "list", "rank", "donor_kind", "situation", "next_step", "reason", "priority", "likelihood", "size",
                  "yearly_value", "likely_gift", "suggested_ask_low", "suggested_ask_high", "chance_of_giving_by_june_pct",
                  "similar_donors_last_year", "expected_value", "years_given_in_a_row", "last_gift_date", "last_gift_amount",
                  "last_contact_date", "last_contact_type", "connections", "check_status"]
# The stricter version: a random code in place of the ID, and bands in place of exact values and dates.
CLAUDE_COLUMNS_DEIDENTIFIED = ["donor_code", "list", "rank", "donor_kind", "situation", "next_step", "priority_band", "likelihood_band",
                               "size_band", "yearly_value_band", "likely_gift_band", "chance_of_giving_by_june_pct",
                               "years_given_in_a_row", "connections", "check_status"]
SITUATION_LABEL = {
    "card_failed": "Monthly card failed",
    "lapsed_two_years": "Gave the last two fiscal years, nothing yet this year",
    "lapsed_one_year": "Gave last fiscal year only, nothing yet this year",
    "first_gift_this_season": "First gift this season",
    "gave_this_year": "Gave this fiscal year; could be asked again",
    "lapsed_longer": "Gave before, but not in the last two fiscal years",
}
_DATE_IN_TEXT = re.compile(r" on [A-Z][a-z]{2} \d{1,2}, \d{4}")


class NamesInClaudeFile(Exception):
    """Raised instead of returning a file that holds a donor's name (or, when de-identified, a donor ID)."""


def file_for_claude(lists: dict, donors: list[dict], detail: str = "full", codes: dict[str, str] | None = None) -> dict:
    """The file staff can give to Claude. Never names, addresses, contact details or ZIP codes.

    detail="full" (default): the donor ID and the real values: scores, amounts, dates, the reason line.
    detail="deidentified":   a random code in place of the ID, and bands in place of exact values and dates.

    As a last check it refuses to build if a donor's name is found in it (and, when de-identified, a donor ID).
    """
    full = detail != "deidentified"
    codes = codes or claude_codes(lists)
    connections = lambda r, strip_dates: "; ".join(  # noqa: E731
        (_DATE_IN_TEXT.sub("", f["label"]) if strip_dates else f["label"])
        # Capacity notes stay out either way: they describe a person's property.
        for f in r["factors"] if f["group"] != "capacity")
    rows = []
    if full:
        for i, t in enumerate(lists["thankFirst"]):
            rows.append([t["constituent_id"], "Thank first", i + 1, "", "Thank only: do not ask for money" if t["thankOnly"] else "Gift not thanked yet",
                         t["nextStep"], t["reason"], "", "", "", "", "", "", "", "", "", "", "", t["gift_date"], t["amount"], "", "", "", ""])
        for name, r in _listed(lists):
            chance, ask = r.get("chance"), r.get("suggestedAsk")
            rows.append([r["constituent_id"], name, r["rank"], r["kind"], SITUATION_LABEL[r["situation"]], r["nextStep"], r["reason"],
                         r["priority"], r.get("likelihood", ""), r.get("size", ""), r["yearlyValue"], r.get("likelyGift") or "",
                         ask["low"] if ask else "", ask["high"] if ask else "", chance["percent"] if chance else "",
                         chance["similarCount"] if chance else "", r["expectedValue"] or "", r["yearsInARow"], r["lastGiftDate"] or "",
                         r["lastGiftAmount"] or "", r["lastContactDate"] or "", r["lastContactType"] or "", connections(r, False),
                         "check status" if r["checkStatus"] else ""])
        header = CLAUDE_COLUMNS
    else:
        for i, t in enumerate(lists["thankFirst"]):
            rows.append([codes.get(t["constituent_id"], ""), "Thank first", i + 1, "",
                         "Thank only: do not ask for money" if t["thankOnly"] else "Gift not thanked yet", t["nextStep"], "", "", "", "",
                         "food drive" if t["in_kind_pounds"] is not None else amount_band(t["amount"]), "", "", "", ""])
        for name, r in _listed(lists):
            rows.append([codes.get(r["constituent_id"], ""), name, r["rank"], r["kind"], SITUATION_LABEL[r["situation"]], r["nextStep"],
                         score_band(int(r["priority"])), score_band(r.get("likelihood")), score_band(r.get("size")), amount_band(r["yearlyValue"]),
                         amount_band(r.get("likelyGift")), r["chance"]["percent"] if r.get("chance") else "", r["yearsInARow"],
                         connections(r, True), "check status" if r["checkStatus"] else ""])
        header = CLAUDE_COLUMNS_DEIDENTIFIED
    content = to_csv(header, rows)
    lower = content.decode("utf-8").lower()
    for d in donors:
        name = d["display_name"].strip().lower()
        if (len(name) >= 3 and name in lower) or (not full and d["constituent_id"].lower() in lower):
            raise NamesInClaudeFile("The file for Claude was not built: a donor name was found in it.")
    suffix = "no-names" if full else "no-names-no-ids"
    return {"fileName": f"for-claude-{lists['asOf']}-{suffix}.csv", "mediaType": CSV_TYPE, "content": content, "hasNames": False}
