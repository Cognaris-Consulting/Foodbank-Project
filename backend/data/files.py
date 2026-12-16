"""backend/data/files.py: reads export files (CSV or Excel) into plain rows. Only the columns the tool uses are kept.

What it accepts:
  * ONE Raiser's Edge export in which each row is a gift and the donor's details are repeated on every row.
    The gifts and the donors are both built from it (one donor per ID; the newest gift's row wins where rows
    disagree; "do not solicit" on any row wins).
  * One workbook with a sheet per export, or separate donor, gift and contact files (the event's format).
A contact log is optional: the tool's own activity log is the contact history.

Tables are recognised by their headings (columns.py) and cell words are read loosely (vocab.py). When the gift
date, amount or donor ID column cannot be found, the table is described in DonorData.column_questions so the
screen can ask which column is which; the answer is saved (column_map.py) and passed back in as column_maps.
ZIP codes, street addresses and summary columns are dropped on read. Macros in an .xlsm workbook are never
loaded or run.
"""

from __future__ import annotations

import csv
import io
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path

from . import columns, vocab
from .column_map import apply_column_map, signature
from .vocab import TYPES, yes_no  # noqa: F401  (kept importable from here, as before)

# Kept for anything that still imports them. The headings themselves now live in columns.HEADINGS.
PHONE_COLUMNS = tuple(columns.HEADINGS["phone"])
EMAIL_COLUMNS = tuple(columns.HEADINGS["email"])


@dataclass
class DonorData:
    donors: list[dict] = field(default_factory=list)
    gifts: list[dict] = field(default_factory=list)
    contacts: list[dict] = field(default_factory=list)
    capacity: list[dict] = field(default_factory=list)
    latest_gift_date: str | None = None
    files: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    # Words the tool did not know, counted: {"gift_type": {"Tribute": 12}, "payment_method": {...},
    # "contact_type": {...}, "constituent_type": {...}, "solicit_code": {...}}. Empty when every word was known.
    unrecognised: dict = field(default_factory=dict)
    # One entry per table whose gift date, amount or donor ID column could not be found, for the screen to ask:
    # {fileName, signature, headings, sampleRows (first 3 rows as text), missing, labels, guesses {field: heading}}.
    column_questions: list = field(default_factory=list)


# ---------------------------------------------------------------- cell readers

_MONTHS = {m: i + 1 for i, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"))}
_EXCEL_EPOCH = date(1899, 12, 30)


def _year(text: str) -> int:
    y = int(text)
    if len(text) <= 2:  # two-digit years: 00-49 are 2000s, 50-99 are 1900s
        y += 2000 if y < 50 else 1900
    return y


def to_iso_date(text: str, day_numbers: bool = False) -> str | None:
    """ISO (2025-12-10), US (12/10/2025, 12/10/25), 10-Dec-2025, Dec 10, 2025 or 20251210.

    A bare 5 or 6 digit number (77001) is a ZIP code, an ID or an amount, never a date, unless day_numbers is True:
    only for a workbook column whose heading says it is a date, where it is an Excel date cell that lost its format."""
    t = str(text or "").strip()
    if not t:
        return None
    try:
        m = re.fullmatch(r"(\d{5})(?:\.\d+)?", t)
        if m and day_numbers and 20_000 <= int(m[1]) <= 80_000:  # an Excel date cell that arrived as a plain number
            return (_EXCEL_EPOCH + timedelta(days=int(m[1]))).isoformat()
        m = re.fullmatch(r"(\d{4})(\d{2})(\d{2})", t)
        if m:
            return date(int(m[1]), int(m[2]), int(m[3])).isoformat()
        m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$", t)
        if m:
            return date(int(m[1]), int(m[2]), int(m[3])).isoformat()
        m = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?:[ T].*)?$", t)
        if m:
            return date(_year(m[3]), int(m[1]), int(m[2])).isoformat()
        m = re.match(r"^(\d{1,2})[- ]([A-Za-z]{3,9})\.?[- ,]+(\d{4}|\d{2})$", t)
        if m and m[2][:3].lower() in _MONTHS:
            return date(_year(m[3]), _MONTHS[m[2][:3].lower()], int(m[1])).isoformat()
        m = re.match(r"^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$", t)
        if m and m[1][:3].lower() in _MONTHS:
            return date(int(m[3]), _MONTHS[m[1][:3].lower()], int(m[2])).isoformat()
    except ValueError:  # February 30 and the like
        return None
    return None


def to_number(text: str) -> float | None:
    """$1,250.00, (100.00) and 100.00- (accounting refunds), -$50, USD 20."""
    t = str(text or "").strip()
    negative = False
    if t.startswith("(") and t.endswith(")"):
        negative, t = True, t[1:-1]
    if t.endswith("-"):
        negative, t = True, t[:-1]
    t = re.sub(r"[$,\s]|usd", "", t, flags=re.I)
    if t.startswith("-"):
        negative, t = not negative, t[1:]
    if not re.fullmatch(r"\d+(\.\d+)?|\.\d+", t):
        return None
    return -float(t) if negative else float(t)


def _one_of(text: str, allowed: list[str]) -> str | None:
    return text.lower() if text.lower() in allowed else None


def _cell_text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, (datetime, date)):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _id(text: str) -> str:
    """Spaces trimmed and letters in capitals, so ' c105 ' in one file matches 'C105' in another."""
    return " ".join(str(text).split()).upper()


def _phone(text: str) -> str | None:
    t = text.strip()
    return t if len(re.sub(r"\D", "", t)) >= 7 and not re.search(r"[A-Za-wyz@]", re.sub(r"(?i)\bext\b", "", t)) else None


def _email(text: str) -> str | None:
    t = text.strip()
    return t if re.fullmatch(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}", t) else None


_gift_kind = lru_cache(maxsize=4096)(vocab.gift_kind)
_payment_method = lru_cache(maxsize=4096)(vocab.payment_method)
_contact_kind = lru_cache(maxsize=4096)(vocab.contact_kind)
_constituent_type = lru_cache(maxsize=4096)(vocab.constituent_type)


# ---------------------------------------------------------------- opening files

def _decode(content: bytes) -> tuple[str, str | None]:
    if content.startswith((b"\xff\xfe", b"\xfe\xff")):
        return content.decode("utf-16", errors="replace"), None
    try:
        return content.decode("utf-8-sig"), None
    except UnicodeDecodeError:
        # Older Excel on Windows saves CSV as Windows-1252: José arrives as bytes UTF-8 cannot read.
        return content.decode("cp1252", errors="replace"), "windows"


def _delimiter(text: str) -> str:
    lines = [line for line in text.splitlines()[:10] if line.strip()]
    sample = "\n".join(lines)
    counts = {d: sample.count(d) for d in (",", "\t", ";", "|")}
    best = max(counts, key=counts.get)
    return best if counts[best] > 0 else ","


def raw_tables(name: str, content: bytes) -> tuple[list[tuple[str, list[list[str]]]], str | None]:
    """([(label, rows including the header row)], 'windows' when the text was not UTF-8). One per CSV or per sheet."""
    if re.search(r"\.(xlsx|xlsm)$", name, re.I):
        from openpyxl import load_workbook

        book = load_workbook(io.BytesIO(content), read_only=True, data_only=True, keep_vba=False)
        tables = []
        for sheet in book.worksheets:
            rows = [[_cell_text(c) for c in row] for row in sheet.iter_rows(values_only=True)]
            rows = [r for r in rows if any(c != "" for c in r)]
            if rows:
                tables.append((f"{name} ({sheet.title})" if len(book.worksheets) > 1 else name, rows))
        return tables, None
    text, note = _decode(content)
    rows = [[c.strip() for c in r] for r in csv.reader(io.StringIO(text, newline=""), delimiter=_delimiter(text))
            if any(c.strip() for c in r)]
    return [(name, rows)], note


def tables_from_bytes(name: str, content: bytes) -> list[tuple[str, list[str], list[list[str]]]]:
    """One (name, header, rows) per CSV file or per sheet of a workbook. The header is the row the headings are on."""
    out = []
    for label, rows in raw_tables(name, content)[0]:
        h = columns.find_header(rows)
        out.append((label, rows[h] if rows else [], rows[h + 1:]))
    return out


# ---------------------------------------------------------------- one donor from one row

def _donor(cid: str, get, get_all, cols: dict) -> dict:
    unknown: list[tuple[str, str]] = []
    raw_type = get("constituent_type")
    ctype, kind, known = _constituent_type(raw_type, get("key_indicator"))
    if not known:
        unknown.append(("constituent_type", raw_type))

    # A column chosen as "solicit codes or do not solicit" may hold Yes / No: Yes means do not solicit.
    cells = get_all("solicit_codes")
    said_yes = any(yes_no(c) is True for c in cells)
    flags, codes = vocab.solicit_flags([c for c in cells if yes_no(c) is None])
    unknown += [("solicit_code", c) for c in codes]
    dns = flags["do_not_solicit"] or said_yes
    if "do_not_solicit" in cols:
        value = get("do_not_solicit")
        answer = yes_no(value)
        if answer is not None:
            dns = dns or answer
        elif not value:
            dns = True  # a blank in a do-not-solicit column means do not ask, so nobody is asked by mistake
        else:  # the column holds codes ("Do Not Solicit", "No Phone Calls")
            more, more_unknown = vocab.solicit_flags([value])
            flags = {k: flags[k] or more[k] for k in flags}
            dns = dns or more["do_not_solicit"] or bool(more_unknown) or not any(more.values())
    if yes_no(get("deceased")) or yes_no(get("inactive")):
        dns = True
    if flags["do_not_call"] and flags["do_not_email"] and flags["do_not_mail"]:
        dns = True

    phones = get_all("phone")
    phone = next((p for p in map(_phone, phones) if p), None)
    email = next((e for e in map(_email, get_all("email") + phones) if e), None)
    has_phone = yes_no(get("has_phone")) if "has_phone" in cols else (phone is not None) if "phone" in cols else None
    has_email = yes_no(get("has_email")) if "has_email" in cols else (email is not None) if "email" in cols or email else None
    # "No phone calls" means never call: no number is offered and the next step is never a call. Email and mail likewise.
    if flags["do_not_call"]:
        phone, has_phone = None, False
    if flags["do_not_email"]:
        email, has_email = None, False

    name = get("display_name") or " ".join(x for x in (get("first_name"), get("last_name")) if x) or get("org_name")
    hours = to_number(get("volunteer_hours_last_12_mo"))
    return {
        "constituent_id": cid,
        "display_name": name,  # blank stays blank: the screen shows the ID, and an ID must never pass for a name
        "constituent_type": ctype,
        "kind": kind,
        "has_email": has_email,
        "has_phone": has_phone,
        "do_not_solicit": dns,
        "do_not_call": flags["do_not_call"] or dns,
        "do_not_email": flags["do_not_email"] or dns,
        "do_not_mail": flags["do_not_mail"] or dns,
        "assigned_to": get("assigned_to") or None,
        "monthly_status": vocab.monthly_status(get("monthly_status")),
        "monthly_amount": to_number(get("monthly_amount")),
        "giving_society_fy26": get("giving_society_fy26") or None,
        # A negative number of hours is a typing mistake: treat it as unknown.
        "volunteer_hours_last_12_mo": hours if hours is not None and hours >= 0 else None,
        "events_attended": [e.strip() for e in re.split(r"[;|]", get("events_attended")) if e.strip()],
        "phone": phone,
        "email": email,
        "_unknown": unknown,
    }


_FLAGS = ("do_not_solicit", "do_not_call", "do_not_email", "do_not_mail")


def _merge_flags(kept: dict, other: dict) -> None:
    for f in _FLAGS:
        kept[f] = kept[f] or other[f]
    if kept["do_not_call"]:
        kept["phone"], kept["has_phone"] = None, False
    if kept["do_not_email"]:
        kept["email"], kept["has_email"] = None, False
    kept["_unknown"] = list(dict.fromkeys(kept["_unknown"] + other["_unknown"]))


# ---------------------------------------------------------------- guesses for the column question

# Offered beside the missing fields whenever a gift table is asked about, each with "Not in this file".
OPTIONAL_GIFT_FIELDS = ["display_name", "gift_type", "solicit_codes", "phone", "email", "gift_id", "acknowledged",
                        "payment_method", "constituent_type"]
# Words in a heading that make it the likeliest column for a field. Checked on the heading in lower case.
_GUESS_WORDS = {
    "gift_date": ("date", "when", "received"),
    "amount": ("amount", "how much", "gift", "amt", "total", "$"),
    "display_name": ("name",),
    "gift_type": ("type", "kind"),
    "solicit_codes": ("solicit", "dns", "do not", "don't", "restriction", "contact pref", "opt out", "no contact"),
    "phone": ("phone", "tel", "mobile", "cell"),
    "email": ("email", "e-mail", "mail address"),
    "gift_id": ("gift id", "gift no", "gift number", "gift ref", "receipt", "transaction", "gift key"),
    "acknowledged": ("ack", "thank"),
    "payment_method": ("pay", "method", "tender"),
    "constituent_type": ("donor type", "constituent", "constituency", "record type", "donor code", "individual"),
}


def _value_test(f: str):
    """For a field, a test one cell must pass, or None when the values alone say too little."""
    if f == "gift_date":
        return lambda v: to_iso_date(v) is not None  # never a bare 5 or 6 digit number (a ZIP code)
    if f == "amount":
        return lambda v: to_number(v) is not None and to_iso_date(v) is None
    if f == "phone":
        return lambda v: _phone(v) is not None
    if f == "email":
        return lambda v: _email(v) is not None
    if f == "solicit_codes":  # real solicit code words ("Do Not Solicit", "No Phone Calls"), not a bare yes / no
        return lambda v: yes_no(v) is None and not vocab.solicit_flags([v])[1]
    if f == "acknowledged":
        return lambda v: yes_no(v) is None and vocab.acknowledged(v) is not None
    if f == "payment_method":
        return lambda v: _payment_method(v)[1]
    if f == "constituent_type":
        return lambda v: _constituent_type(v, "")[2]
    if f == "gift_type":
        return lambda v: _gift_kind(v, "", 1.0)[1]
    return None


def _guesses(header: list[str], body: list[list[str]], found: dict[str, list[int]], fields: list[str]) -> dict[str, str]:
    """The likeliest column for each field: the ones recognised by heading, then for each field asked about the
    column whose values fit, preferring a heading with the field's words in it ("date", "when", "received" for the
    gift date; "amount", "how much", "gift" for the amount)."""
    guesses = {f: header[cols[0]] for f, cols in found.items() if f in columns.MAPPABLE_FIELDS and header[cols[0]]}
    taken = {header.index(h) for h in guesses.values()}
    sample = body[:20]

    def share(i, test):
        values = [r[i] for r in sample if i < len(r) and str(r[i]).strip()]
        return sum(1 for v in values if test(str(v).strip())) / len(values) if values else 0

    for f in fields:
        if f in guesses:
            continue
        test, words = _value_test(f), _GUESS_WORDS.get(f, ())
        best = None
        for i, h in enumerate(header):
            if i in taken or not str(h or "").strip():
                continue
            low = str(h).lower()
            named = any(w in low for w in words)
            if f == "constituent_id":
                ok = bool(re.search(r"(id|number|no|ref|key)$|^(donor|constituent|account)", columns.compact(h)))
            elif f == "gift_date":
                ok = share(i, test) >= 0.8
            elif f == "amount":
                ok = share(i, test) >= 0.8 and (named or share(i, lambda v: "$" in v or "." in v) > 0)
            elif f in ("display_name", "gift_id"):
                ok = named
            elif f == "solicit_codes":  # blanks are normal here (most donors have no code)
                ok = named or share(i, test) >= 0.8
            elif f == "acknowledged":  # a yes / no column counts when its heading says thanked or acknowledged
                ok = share(i, test) >= 0.8 or (named and share(i, lambda v: vocab.acknowledged(v) is not None) >= 0.8)
            elif test is not None:
                ok = share(i, test) >= 0.8 and (named or f in ("phone", "email", "payment_method"))
            else:
                ok = named
            if not ok:
                continue
            score = (named, share(i, test) if test else 0)
            if best is None or score > best[0]:
                best = (score, i)
        if best is not None:
            guesses[f] = header[best[1]]
            taken.add(best[1])
    return guesses


def _question(label, header, body, found, missing) -> dict:
    offered = [f for f in OPTIONAL_GIFT_FIELDS if f not in missing]
    return {
        "fileName": label, "signature": signature(header), "headings": list(header),
        "sampleRows": [[str(c) for c in r] for r in body[:3]], "missing": missing,
        "labels": {f: columns.FIELD_LABELS[f] for f in missing}, "optional": offered,
        "guesses": _guesses(header, body, found, missing + offered),
    }


def _plural(n: int, one: str, many: str) -> str:
    return f"{n:,} {one if n == 1 else many}"


_UNKNOWN_WORDING = {
    "gift_type": ("gift has", "gifts have", "the type", "It is counted as an ordinary gift.", "They are counted as ordinary gifts."),
    "payment_method": ("gift has", "gifts have", "the payment method", "It is still counted.", "They are still counted."),
    "contact_type": ("contact has", "contacts have", "the type", "It is counted as an 'other' contact.",
                     "They are counted as 'other' contacts."),
    "constituent_type": ("donor has", "donors have", "the type", "They are shown as 'Other'.", "They are shown as 'Other'."),
    "solicit_code": ("donor has", "donors have", "the solicit code", "They were left on the list; check what that code means.",
                     "They were left on the list; check what that code means."),
}


def _unknown_warnings(unrecognised: dict[str, Counter]) -> list[str]:
    out = []
    for kind, counts in unrecognised.items():
        one, many, what, it, they = _UNKNOWN_WORDING[kind]
        ranked = counts.most_common()
        for word, n in ranked[:5]:
            out.append(f"{n:,} {one if n == 1 else many} {what} '{word}', which this tool does not know. {it if n == 1 else they}")
        if len(ranked) > 5:
            out.append(f"{len(ranked) - 5} more unknown {what.replace('the ', '')} words were found; the screen lists them all.")
    return out


# ---------------------------------------------------------------- the reader

def read_files(files: list[tuple[str, bytes]], column_maps: dict | None = None, today: date | str | None = None) -> DonorData:
    """files: (file name, raw bytes). Order and names do not matter.

    column_maps: the saved answers to "which column is which?" (column_map.load()). today: for tests; a gift or
    contact dated after it is left out as a typing mistake.
    """
    today_iso = (today if isinstance(today, str) else (today or date.today()).isoformat())
    data = DonorData()
    donors: list[dict] = []
    row_donors: list[tuple[str, dict]] = []  # (gift date, donor) from one-file exports
    gifts: list[dict] = []
    contacts: list[dict] = []
    unrecognised: dict[str, Counter] = {}
    unknown_tables: list[tuple] = []
    future_gifts: list[str] = []
    future_contacts: list[str] = []
    refunds = pledges = 0
    warned_ack = False
    no_solicit_column: list[tuple[str, str]] = []  # (table, kind): warned about only if its donors are used
    forced_for = (lambda row: apply_column_map(row, column_maps)) if column_maps else (lambda row: None)

    def count(kind: str, word: str) -> None:
        word = " ".join(word.split())
        # A "type" that holds a note (a name, a phone number, an email) is not repeated on the screen.
        if "@" in word or len(re.sub(r"\D", "", word)) >= 7 or len(word) > 40:
            word = "(a note, not a type)"
        unrecognised.setdefault(kind, Counter())[word] += 1

    for file_name, content in files:
        try:
            tables, note = raw_tables(file_name, content)
        except Exception:  # not a readable workbook
            data.warnings.append(f'"{file_name}" could not be opened. Save it as CSV or .xlsx and try again.')
            continue
        if note == "windows":
            data.warnings.append(f'"{file_name}" was saved in an older Windows format, so it was read as Windows text. '
                                 "Check that names with accents look right.")
        is_book = bool(re.search(r"\.(xlsx|xlsm)$", file_name, re.I))
        for name, all_rows in tables:
            h = columns.find_header(all_rows, forced_for)
            header = list(all_rows[h]) if all_rows else []
            rows = all_rows[h + 1:]
            forced = apply_column_map(header, column_maps) or {}
            found = columns.recognise(header, forced)
            kind = "gifts" if {"amount", "gift_date"} & set(forced) else columns.table_kind(found)
            report = {"kind": kind, "fileName": name, "rows": len(rows), "skipped": 0, "droppedColumns": [], "columns": {}}
            data.files.append(report)
            if kind == "unknown":
                unknown_tables.append((name, header, rows, found))
                data.warnings.append(f'"{name}" was not recognised, so it was not used.')
                continue
            cols = columns.columns_for(kind, found)
            report["columns"] = {f: header[c[0]] for f, c in cols.items()}
            used = {i for c in cols.values() for i in c}
            report["droppedColumns"] = [x for i, x in enumerate(header) if i not in used and x]
            missing = [f for f in columns.REQUIRED[kind] if f not in cols]
            if kind == "contacts" and missing == ["contact_type"] and "action_type" in cols:
                missing = []
            if missing:
                report["skipped"] = len(rows)
                labels = ", ".join(columns.FIELD_LABELS.get(f, f).lower() for f in missing)
                if kind == "gifts":
                    data.column_questions.append(_question(name, header, rows, found, missing))
                    data.warnings.append(f'"{name}" looks like a gift export, but the tool could not find the {labels} '
                                         "column, so it was not used. Choose the right columns on the screen and it will be read.")
                else:
                    data.warnings.append(f'"{name}" is missing the {labels} column, so it was not used.')
                continue
            if not rows:
                data.warnings.append(f'"{name}" has headings but no rows, so nothing was read from it.')
            if kind == "appeals":
                continue
            # Every gift table gives donors too (used when no donor file is loaded): a one-file export with only the
            # donor ID still lists each donor, shown by ID until a name is known.
            donor_details = kind in ("donors", "gifts")
            if kind == "gifts":
                report["alsoDonors"] = True
                if "acknowledged" not in cols and "acknowledged_on" not in cols and not warned_ack:
                    warned_ack = True
                    data.warnings.append("The gift export has no column saying which gifts were acknowledged, so the tool "
                                         'cannot tell which still need a thank-you. Thank first needs that column ("Acknowledge" '
                                         'or "Acknowledge Date"); everything else works without it.')
            if donor_details and kind in ("donors", "gifts") and not set(cols) & {"do_not_solicit", "solicit_codes"}:
                no_solicit_column.append((name, kind))

            # An Excel day number (45000) is read as a date only in a workbook column whose heading says "date".
            def day_numbers(f: str) -> bool:
                return is_book and bool(cols.get(f)) and "date" in str(header[cols[f][0]]).lower()
            dn_gift, dn_ack, dn_contact = day_numbers("gift_date"), day_numbers("acknowledged_on"), day_numbers("contact_date")
            skipped_before, donors_before = report["skipped"], len(row_donors)

            def get(row: list[str], f: str) -> str:
                for i in cols.get(f, ()):
                    if i < len(row) and row[i] is not None and str(row[i]).strip():
                        return str(row[i]).strip()
                return ""

            def get_all(row: list[str], f: str) -> list[str]:
                return [str(row[i]).strip() for i in cols.get(f, ()) if i < len(row) and row[i] is not None and str(row[i]).strip()]

            for row in rows:
                cid = _id(get(row, "constituent_id"))
                if not cid:
                    report["skipped"] += 1
                    continue
                g = lambda f, row=row: get(row, f)  # noqa: E731
                ga = lambda f, row=row: get_all(row, f)  # noqa: E731
                if kind == "donors":
                    donors.append(_donor(cid, g, ga, cols))
                elif kind == "gifts":
                    gift_date, amount = to_iso_date(g("gift_date"), dn_gift), to_number(g("amount"))
                    if donor_details:
                        row_donors.append((gift_date or "", _donor(cid, g, ga, cols)))
                    if gift_date is None or amount is None:
                        report["skipped"] += 1
                        continue
                    gift_type, method_text = g("gift_type"), g("payment_method")
                    gkind, known = _gift_kind(gift_type, method_text, amount)
                    if not known:
                        count("gift_type", gift_type)
                    method, method_known = _payment_method(method_text)
                    if not method_known:
                        count("payment_method", method_text)
                    if gift_date > today_iso:
                        future_gifts.append(gift_date)
                        continue
                    if gkind == "refund":
                        amount = -abs(amount)
                        refunds += 1
                    elif gkind in ("pledge", "write_off"):
                        pledges += 1
                    stock = vocab.is_stock(gift_type)
                    pounds = re.search(r"([\d,]+)\s*lb", gift_type, re.I)
                    gifts.append({
                        "gift_id": g("gift_id") or f"row-{len(gifts) + 1}",
                        "constituent_id": cid,
                        "gift_date": gift_date,
                        "amount": amount,
                        "payment_method": method_text or ("Stock" if stock else ""),
                        "gift_type": gift_type,
                        # one_time, recurring, event, sponsorship, grant, in_kind, other, refund (negative amount),
                        # pledge and write_off (promises: not money received).
                        "kind": gkind,
                        "method": "stock" if stock and method in (None, "other") else method,
                        # Money received (or, for a refund, given back). Pledges, write-offs and food drives are not.
                        "counts_as_money": gkind in vocab.MONEY_KINDS,
                        "in_kind_pounds": int(pounds[1].replace(",", "")) if pounds else None,
                        # Only a clear "no" means a thank-you is due. A blank is unknown, and unknown is never
                        # counted as "not thanked", or one missing column would put every gift on Thank first.
                        "acknowledged": (vocab.acknowledged(g("acknowledged")) if "acknowledged" in cols
                                         else True if to_iso_date(g("acknowledged_on"), dn_ack) else None) is not False,
                        # True only when the export clearly says it was thanked (a blank or missing column is not
                        # "thanked"). Used by the new-gifts list, which keeps a gift until it is thanked.
                        "thanked_in_export": (vocab.acknowledged(g("acknowledged")) if "acknowledged" in cols
                                              else None) is True or to_iso_date(g("acknowledged_on"), dn_ack) is not None,
                        "_fund": g("fund"),
                    })
                elif kind == "contacts":
                    contact_date = to_iso_date(g("contact_date"), dn_contact)
                    if contact_date is None:
                        report["skipped"] += 1
                        continue
                    if contact_date > today_iso:
                        future_contacts.append(contact_date)
                        continue
                    ctype, atype = g("contact_type"), g("action_type")
                    ckind, known = _contact_kind(ctype, atype)
                    if not known:
                        count("contact_type", ctype or atype)
                    outcome = g("outcome")
                    contacts.append({"date": contact_date, "constituent_id": cid, "staff_role": g("staff_role"),
                                     "contact_type": ctype or atype, "outcome": outcome,
                                     "contact_kind": ckind, "reached": vocab.reached(outcome, ckind)})
                else:
                    prop = to_number(g("property_count"))
                    data.capacity.append({
                        "constituent_id": cid,
                        "home_value_band": _one_of(g("home_value_band"), ["under_200k", "200k_400k", "400k_700k", "700k_1m", "1m_2m", "2m_plus"]),
                        "years_in_home_band": _one_of(g("years_in_home_band"), ["under_3", "3_9", "10_19", "20_plus"]),
                        "property_count": int(prop) if prop is not None and prop >= 1 and prop == int(prop) else None,
                        "large_land": yes_no(g("large_land")),
                        "match_confidence": _one_of(g("match_confidence"), ["high", "medium", "low"]),
                        "foundation_assets_band": _one_of(g("foundation_assets_band"), ["under_1m", "1m_10m", "10m_100m", "100m_plus"]),
                        "foundation_grants_band": _one_of(g("foundation_grants_band"), ["under_50k", "50k_250k", "250k_1m", "1m_plus"]),
                    })
            if kind == "gifts" and forced and rows and report["skipped"] - skipped_before >= len(rows):
                # The columns chosen earlier for these headings gave no gifts at all: ask again rather than load nothing.
                del row_donors[donors_before:]
                data.column_questions.append(_question(name, header, rows, columns.recognise(header),
                                                       list(columns.REQUIRED_GIFT_FIELDS)))
                data.warnings.append(f'The columns chosen before for "{name}" gave no gifts, so the tool is asking again.')
            elif report["skipped"]:
                data.warnings.append(f'{report["skipped"]} row(s) in "{name}" could not be read and were left out.')

    # Donors. A donor file wins; without one, the donors come from the gift rows of a one-file export.
    by_id: dict[str, dict] = {}
    duplicates = 0
    for d in donors:
        first = by_id.get(d["constituent_id"])
        if first:
            duplicates += 1
            _merge_flags(first, d)
        else:
            by_id[d["constituent_id"]] = d
    if duplicates:
        data.warnings.append(f"{duplicates} donor(s) were listed more than once. One row was kept for each.")
    from_rows = not by_id and bool(row_donors)
    if from_rows:
        for _, d in sorted(row_donors, key=lambda pair: pair[0]):  # oldest first, so the newest gift's row wins
            kept = by_id.get(d["constituent_id"])
            if kept is None:
                by_id[d["constituent_id"]] = d
                continue
            for k, v in d.items():
                if k not in _FLAGS and k != "_unknown" and v not in (None, "", []):
                    kept[k] = v
            _merge_flags(kept, d)
    for name, kind in no_solicit_column:
        if kind == "donors" or from_rows:
            data.warnings.append(f'"{name}" has no solicit-code column, so the tool cannot tell who asked not to be '
                                 'contacted. Add "Solicit Codes" to the export before calling anyone.')
            break
    for d in by_id.values():
        for kind, word in d.pop("_unknown"):
            count(kind, word)
    data.donors = list(by_id.values())

    # The same gift or contact loaded twice (the same file dropped again, or two overlapping exports) counts once.
    # A gift split across funds shares its gift ID, so the fund is part of the key.
    seen_gifts: dict = {}
    unique_gifts, disagree = [], 0
    for g in gifts:
        if g["gift_id"].startswith("row-"):
            key = f'{g["constituent_id"]}|{g["gift_date"]}|{g["amount"]}|{g["gift_type"]}|{g["gift_id"]}'
        else:
            key = (g["gift_id"], g["_fund"])
        first = seen_gifts.get(key)
        if first is not None:
            if (first["amount"], first["gift_date"], first["constituent_id"]) != (g["amount"], g["gift_date"], g["constituent_id"]):
                disagree += 1
            continue
        seen_gifts[key] = g
        unique_gifts.append(g)
    for g in unique_gifts:
        del g["_fund"]
    seen_contacts: set[tuple] = set()
    unique_contacts = []
    for c in contacts:
        key = (c["date"], c["constituent_id"], c["staff_role"], c["contact_type"], c["outcome"])
        if key in seen_contacts:
            continue
        seen_contacts.add(key)
        unique_contacts.append(c)
    repeats = len(gifts) - len(unique_gifts) + len(contacts) - len(unique_contacts)
    if repeats:
        data.warnings.append(f"{repeats:,} gift or contact row(s) appeared more than once and were counted once.")
    if disagree:
        data.warnings.append(f"{_plural(disagree, 'gift ID appears', 'gift IDs appear')} twice with a different amount, "
                             "date or donor. The first was kept; check the export.")
    gifts, contacts = unique_gifts, unique_contacts

    known = (lambda cid: cid in by_id) if by_id else (lambda cid: True)
    data.gifts = [g for g in gifts if known(g["constituent_id"])]
    data.contacts = [c for c in contacts if known(c["constituent_id"])]
    orphans = len(gifts) - len(data.gifts) + len(contacts) - len(data.contacts)
    if orphans:
        data.warnings.append(f"{orphans} gift or contact row(s) named a donor who is not in the donor file and were left out.")

    if refunds:
        data.warnings.append(f"{_plural(refunds, 'refund was', 'refunds were')} found. Each is kept as a negative amount and "
                             "taken off that donor's giving; a refund never counts as a gift.")
    if pledges:
        data.warnings.append(f"{_plural(pledges, 'pledge or write-off was', 'pledges or write-offs were')} found. A pledge is "
                             "a promise, not money received, so it is not counted in anyone's giving; its payments are.")
    for dates, one, many in ((future_gifts, "gift", "gifts"), (future_contacts, "contact", "contacts")):
        if len(dates) == 1:
            data.warnings.append(f"1 {one} is dated {dates[0]}, in the future; it was left out. Check the export.")
        elif dates:
            data.warnings.append(f"{len(dates):,} {many} are dated in the future (the latest is {max(dates)}); they were left "
                                 "out. Check the export.")
    data.unrecognised = {k: dict(v) for k, v in unrecognised.items() if v}
    data.warnings += _unknown_warnings(unrecognised)

    # No gifts read at all: any table nobody recognised may be the gift export under headings we have never seen.
    if not any(f["kind"] == "gifts" and f["skipped"] < f["rows"] for f in data.files):
        for name, header, rows, found in unknown_tables:
            if header and rows:
                data.column_questions.append(_question(name, header, rows, found,
                                                       [f for f in columns.REQUIRED_GIFT_FIELDS if f not in found]))

    kinds = {f["kind"] for f in data.files}
    if not data.donors:
        data.warnings.append("No donor file was found. Add the donor (constituent) export, or include the donor's name "
                             "and solicit codes in the gift export.")
    if "gifts" not in kinds:
        data.warnings.append("No gift file was found. Add the gift export.")
    data.latest_gift_date = max((g["gift_date"] for g in data.gifts if g["amount"] > 0 and g["kind"] not in ("pledge", "write_off")),
                                default=None)
    return data


def read_folder(folder: str | Path, column_maps: dict | None = None) -> DonorData:
    """Reads every CSV and Excel file in a folder. Files with ANSWER_KEY in the name are never opened."""
    paths = sorted(p for p in Path(folder).iterdir()
                   if p.suffix.lower() in (".csv", ".xlsx", ".xlsm") and "ANSWER_KEY" not in p.name.upper())
    return read_files([(p.name, p.read_bytes()) for p in paths], column_maps)


_CHECK = [
    ("donors", "Donors", "required", "The donor file is missing. Without it there is nobody to list."),
    ("gifts", "Gifts", "required", "The gift file is missing. Without gifts nobody can be ranked."),
    # Optional: the tool's own activity log is the contact history. An export's contact log only adds to it.
    ("contacts", "Contact log", "optional", ""),
    ("capacity", "Capacity file", "optional", ""),
]


def check_files(data: DonorData) -> dict:
    """Did every file we need arrive? `ok` is False when a required file is missing or empty."""
    used = {"donors": len(data.donors), "gifts": len(data.gifts), "contacts": len(data.contacts), "capacity": len(data.capacity)}
    items, cautions = [], []
    for kind, label, needed, missing in _CHECK:
        reports = [f for f in data.files if f["kind"] == kind]
        if kind == "donors" and not reports:  # one-file export: the donors came from the gift rows
            reports = [f for f in data.files if f["kind"] == "gifts" and f.get("alsoDonors")]
        skipped, total = sum(f["skipped"] for f in reports), sum(f["rows"] for f in reports)
        found = used[kind] > 0
        note = "" if found else missing
        if found and total and skipped / total > 0.05:
            note = f"{skipped:,} of {total:,} rows in the {label.lower()} file could not be read. Check it is the right export."
        if note and (found or needed == "recommended"):
            cautions.append(note)
        items.append({"kind": kind, "label": label, "needed": needed, "found": found, "rows": used[kind], "skipped": skipped,
                      "fileName": reports[0]["fileName"] if reports else None, "note": note})
    if used["donors"] and used["gifts"]:
        with_gifts = {g["constituent_id"] for g in data.gifts}
        share = sum(d["constituent_id"] in with_gifts for d in data.donors) / used["donors"]
        if share < 0.5:
            cautions.append(f"Only {round(share * 100)}% of the donors have any gift in the gift file. The two files may be from different exports.")
    missing_required = [i["label"] for i in items if i["needed"] == "required" and not i["found"]]
    summary = " · ".join(
        f"{i['label']} {i['rows']:,}" if i["found"] else f"{i['label']} {'not loaded (optional)' if i['needed'] == 'optional' else 'MISSING'}"
        for i in items)
    return {"ok": not missing_required, "items": items, "missingRequired": missing_required, "summary": summary, "cautions": cautions}
