"""backend/data/files.py: reads export files (CSV or Excel) into plain rows. Only allow-listed columns are kept.

Files are recognised by their columns, not their names. ZIP codes and the export's
summary columns are dropped on read. Macros in an .xlsm workbook are never loaded or run.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

# Optional contact columns. The event's export has only has_phone / has_email; a real export may carry the values.
# They are shown on the staff laptop only and never go into the file for Claude. Matched case-insensitively.
PHONE_COLUMNS = ("phone", "phone_number", "phone number", "home_phone", "mobile")
EMAIL_COLUMNS = ("email", "email_address", "email address")

KEPT = {
    "donors": (
        ["constituent_id", "constituent_type", "do_not_solicit"],
        ["constituent_id", "display_name", "constituent_type", "has_email", "has_phone", "do_not_solicit", "assigned_to",
         "monthly_status", "monthly_amount", "giving_society_fy26", "volunteer_hours_last_12_mo", "events_attended"]
        + list(PHONE_COLUMNS) + list(EMAIL_COLUMNS),
    ),
    "gifts": (
        ["constituent_id", "gift_date", "amount"],
        ["gift_id", "constituent_id", "gift_date", "amount", "payment_method", "appeal_code", "fund", "gift_type",
         "acknowledged", "acknowledged_on"],
    ),
    "contacts": (["constituent_id", "date", "contact_type"], ["date", "constituent_id", "staff_role", "contact_type", "outcome"]),
    "appeals": (["appeal_code"], []),
    "capacity": (
        ["constituent_id"],
        ["constituent_id", "home_value_band", "years_in_home_band", "property_count", "large_land", "match_confidence",
         "foundation_assets_band", "foundation_grants_band", "capacity_file_date"],
    ),
}

TYPES = ["Individual", "Household", "Business", "Faith or civic group", "Foundation"]


@dataclass
class DonorData:
    donors: list[dict] = field(default_factory=list)
    gifts: list[dict] = field(default_factory=list)
    contacts: list[dict] = field(default_factory=list)
    capacity: list[dict] = field(default_factory=list)
    latest_gift_date: str | None = None
    files: list[dict] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def detect_kind(header: list[str]) -> str:
    h = {c.lower() for c in header}
    if "gift_id" in h or {"gift_date", "amount"} <= h:
        return "gifts"
    if "contact_type" in h:
        return "contacts"
    if h & {"home_value_band", "match_confidence", "foundation_assets_band"}:
        return "capacity"
    if "appeal_name" in h:
        return "appeals"
    if h & {"constituent_type", "display_name", "do_not_solicit"}:
        return "donors"
    return "unknown"


def yes_no(text: str) -> bool | None:
    t = text.lower()
    if t in ("yes", "y", "true", "1"):
        return True
    if t in ("no", "n", "false", "0"):
        return False
    return None


def to_iso_date(text: str) -> str | None:
    t = text.strip()
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", t)
    if m:
        y, mo, d = int(m[1]), int(m[2]), int(m[3])
    else:
        m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})$", t)
        if not m:
            return None
        mo, d, y = int(m[1]), int(m[2]), int(m[3])
        if y < 100:
            y += 2000
    try:
        return date(y, mo, d).isoformat()
    except ValueError:
        return None


def to_number(text: str) -> float | None:
    t = re.sub(r"[$,\s]", "", text)
    if not re.match(r"^-?\d+(\.\d+)?$", t):
        return None
    return float(t)


def _gift_kind(gift_type: str, method: str) -> str:
    t = gift_type.lower()
    if t.startswith("in-kind") or t.startswith("in kind") or method.lower() == "in-kind":
        return "in_kind"
    if t in ("one-time", "one time"):
        return "one_time"
    if t == "recurring":
        return "recurring"
    if t.startswith("event"):
        return "event"
    if t in ("sponsorship", "grant"):
        return t
    return "other"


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


def tables_from_bytes(name: str, content: bytes) -> list[tuple[str, list[str], list[list[str]]]]:
    """One (name, header, rows) per CSV file or per sheet of a workbook."""
    if re.search(r"\.(xlsx|xlsm)$", name, re.I):
        from openpyxl import load_workbook

        book = load_workbook(io.BytesIO(content), read_only=True, data_only=True, keep_vba=False)
        tables = []
        for sheet in book.worksheets:
            rows = [[_cell_text(c) for c in row] for row in sheet.iter_rows(values_only=True)]
            rows = [r for r in rows if any(c != "" for c in r)]
            if rows:
                label = f"{name} ({sheet.title})" if len(book.worksheets) > 1 else name
                tables.append((label, [h.strip() for h in rows[0]], rows[1:]))
        return tables
    text = content.decode("utf-8-sig", errors="replace")
    rows = [r for r in csv.reader(io.StringIO(text, newline="")) if any(c.strip() for c in r)]
    if not rows:
        return [(name, [], [])]
    return [(name, [h.strip() for h in rows[0]], rows[1:])]


def read_files(files: list[tuple[str, bytes]]) -> DonorData:
    """files: (file name, raw bytes). Order and names do not matter."""
    data = DonorData()
    donors: list[dict] = []
    gifts: list[dict] = []
    contacts: list[dict] = []

    for file_name, content in files:
        try:
            tables = tables_from_bytes(file_name, content)
        except Exception:  # not a readable workbook
            data.warnings.append(f'"{file_name}" could not be opened. Save it as CSV or .xlsx and try again.')
            continue
        for name, header, rows in tables:
            kind = detect_kind(header)
            report = {"kind": kind, "fileName": name, "rows": len(rows), "skipped": 0, "droppedColumns": []}
            data.files.append(report)
            if kind == "unknown":
                data.warnings.append(f'"{name}" was not recognised, so it was not used.')
                continue
            required, kept = KEPT[kind]
            index = {h.lower(): i for i, h in enumerate(header)}
            missing = [c for c in required if c not in index]
            if missing:
                data.warnings.append(f'"{name}" is missing the column(s) {", ".join(missing)}, so it was not used.')
                report["skipped"] = len(rows)
                continue
            report["droppedColumns"] = [h for h in header if h.lower() not in kept]
            if kind == "appeals":
                continue
            if kind == "gifts" and "acknowledged" not in index:
                data.warnings.append(f'"{name}" has no "acknowledged" column, so the tool cannot tell which gifts still need a thank-you. Thank first will be empty.')

            def get(row: list[str], col: str) -> str:
                i = index.get(col)
                return row[i].strip() if i is not None and i < len(row) and row[i] is not None else ""

            for row in rows:
                cid = get(row, "constituent_id")
                if not cid:
                    report["skipped"] += 1
                    continue
                if kind == "donors":
                    raw_type = get(row, "constituent_type")
                    ctype = next((t for t in TYPES if t.lower() == raw_type.lower()), "Other")
                    status = get(row, "monthly_status").lower()
                    donors.append({
                        "constituent_id": cid,
                        "display_name": get(row, "display_name"),
                        "constituent_type": ctype,
                        "kind": "person" if ctype in ("Individual", "Household") else "organization",
                        "has_email": yes_no(get(row, "has_email")),
                        "has_phone": yes_no(get(row, "has_phone")),
                        # Blank or unreadable = do not solicit, so nobody is asked by mistake.
                        "do_not_solicit": yes_no(get(row, "do_not_solicit")) is not False,
                        "assigned_to": get(row, "assigned_to") or None,
                        "monthly_status": "Active" if status == "active" else "Ended by donor" if status.startswith("ended")
                        else "Card failed" if "fail" in status else None,
                        "monthly_amount": to_number(get(row, "monthly_amount")),
                        "giving_society_fy26": get(row, "giving_society_fy26") or None,
                        # A negative number of hours is a typing mistake: treat it as unknown.
                        "volunteer_hours_last_12_mo": (lambda h: h if h is not None and h >= 0 else None)(to_number(get(row, "volunteer_hours_last_12_mo"))),
                        "events_attended": [e.strip() for e in re.split(r"[;|]", get(row, "events_attended")) if e.strip()],
                        "phone": next((v for v in (get(row, c) for c in PHONE_COLUMNS) if v), None),
                        "email": next((v for v in (get(row, c) for c in EMAIL_COLUMNS) if v), None),
                    })
                elif kind == "gifts":
                    gift_date, amount = to_iso_date(get(row, "gift_date")), to_number(get(row, "amount"))
                    if gift_date is None or amount is None or amount < 0:
                        report["skipped"] += 1
                        continue
                    gift_type, method = get(row, "gift_type"), get(row, "payment_method")
                    pounds = re.search(r"([\d,]+)\s*lb", gift_type, re.I)
                    gifts.append({
                        "gift_id": get(row, "gift_id") or f"row-{len(gifts) + 1}",
                        "constituent_id": cid,
                        "gift_date": gift_date,
                        "amount": amount,
                        "payment_method": method,
                        "gift_type": gift_type,
                        "kind": _gift_kind(gift_type, method),
                        "in_kind_pounds": int(pounds[1].replace(",", "")) if pounds else None,
                        # Only a clear "no" means a thank-you is due. A blank is unknown, and unknown is never
                        # counted as "not thanked", or one missing column would put every gift on Thank first.
                        "acknowledged": yes_no(get(row, "acknowledged")) is not False,
                    })
                elif kind == "contacts":
                    contact_date = to_iso_date(get(row, "date"))
                    if contact_date is None:
                        report["skipped"] += 1
                        continue
                    contacts.append({"date": contact_date, "constituent_id": cid, "staff_role": get(row, "staff_role"),
                                     "contact_type": get(row, "contact_type"), "outcome": get(row, "outcome")})
                else:
                    count = to_number(get(row, "property_count"))
                    data.capacity.append({
                        "constituent_id": cid,
                        "home_value_band": _one_of(get(row, "home_value_band"), ["under_200k", "200k_400k", "400k_700k", "700k_1m", "1m_2m", "2m_plus"]),
                        "years_in_home_band": _one_of(get(row, "years_in_home_band"), ["under_3", "3_9", "10_19", "20_plus"]),
                        "property_count": int(count) if count is not None and count >= 1 and count == int(count) else None,
                        "large_land": yes_no(get(row, "large_land")),
                        "match_confidence": _one_of(get(row, "match_confidence"), ["high", "medium", "low"]),
                        "foundation_assets_band": _one_of(get(row, "foundation_assets_band"), ["under_1m", "1m_10m", "10m_100m", "100m_plus"]),
                        "foundation_grants_band": _one_of(get(row, "foundation_grants_band"), ["under_50k", "50k_250k", "250k_1m", "1m_plus"]),
                    })
            if report["skipped"]:
                data.warnings.append(f'{report["skipped"]} row(s) in "{name}" could not be read and were left out.')

    by_id: dict[str, dict] = {}
    duplicates = 0
    for d in donors:
        first = by_id.get(d["constituent_id"])
        if first:
            duplicates += 1
            first["do_not_solicit"] = first["do_not_solicit"] or d["do_not_solicit"]
        else:
            by_id[d["constituent_id"]] = d
    if duplicates:
        data.warnings.append(f"{duplicates} donor(s) were listed more than once. One row was kept for each.")
    data.donors = list(by_id.values())

    # The same gift or contact loaded twice (the same file dropped again, or two overlapping exports) counts once.
    seen_gifts: set[str] = set()
    unique_gifts = []
    for g in gifts:
        key = g["gift_id"] if not g["gift_id"].startswith("row-") else f'{g["constituent_id"]}|{g["gift_date"]}|{g["amount"]}|{g["gift_type"]}|{g["gift_id"]}'
        if key in seen_gifts:
            continue
        seen_gifts.add(key)
        unique_gifts.append(g)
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
    gifts, contacts = unique_gifts, unique_contacts

    known = (lambda cid: cid in by_id) if by_id else (lambda cid: True)
    data.gifts = [g for g in gifts if known(g["constituent_id"])]
    data.contacts = [c for c in contacts if known(c["constituent_id"])]
    orphans = len(gifts) - len(data.gifts) + len(contacts) - len(data.contacts)
    if orphans:
        data.warnings.append(f"{orphans} gift or contact row(s) named a donor who is not in the donor file and were left out.")

    kinds = {f["kind"] for f in data.files}
    if "donors" not in kinds:
        data.warnings.append("No donor file was found. Add the donor (constituent) export.")
    if "gifts" not in kinds:
        data.warnings.append("No gift file was found. Add the gift export.")
    if "contacts" not in kinds:
        data.warnings.append("No contact log was found, so nobody can be left out for a recent contact.")
    data.latest_gift_date = max((g["gift_date"] for g in data.gifts), default=None)
    return data


def read_folder(folder: str | Path) -> DonorData:
    """Reads every CSV and Excel file in a folder. Files with ANSWER_KEY in the name are never opened."""
    paths = sorted(p for p in Path(folder).iterdir()
                   if p.suffix.lower() in (".csv", ".xlsx", ".xlsm") and "ANSWER_KEY" not in p.name.upper())
    return read_files([(p.name, p.read_bytes()) for p in paths])


_CHECK = [
    ("donors", "Donors", "required", "The donor file is missing. Without it there is nobody to list."),
    ("gifts", "Gifts", "required", "The gift file is missing. Without gifts nobody can be ranked."),
    ("contacts", "Contact log", "recommended",
     "The contact log is missing, so donors you reached recently cannot be left off the list. Add it if you have it."),
    ("capacity", "Capacity file", "optional", ""),
]


def check_files(data: DonorData) -> dict:
    """Did every file we need arrive? `ok` is False when a required file is missing or empty."""
    used = {"donors": len(data.donors), "gifts": len(data.gifts), "contacts": len(data.contacts), "capacity": len(data.capacity)}
    items, cautions = [], []
    for kind, label, needed, missing in _CHECK:
        reports = [f for f in data.files if f["kind"] == kind]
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
