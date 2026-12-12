#!/usr/bin/env python3
"""Make a slim, name-free file from Montgomery County's certified appraisal roll.

    python3 tools/appraisal/slim.py ROLL.zip SLIM.csv

Keeps the property's own address, market value, deed date and acreage. Owner
names, mailing addresses and exemption flags are never read. Any property whose
owner is marked confidential or address-suppressed is left out completely.

Uses only the Python standard library and prints counts, never rows.
Column positions come from the county's "Legacy 8.0.33 Appraisal Export Layout".
"""
import csv
import io
import sys
import zipfile
from collections import Counter
from datetime import datetime
from pathlib import Path

# name: (first position, last position), counted from 1 as in the layout document
FIELDS = {
    "prop_id": (1, 12),
    "prop_type_cd": (13, 17),
    "situs_num": (4460, 4474),
    "situs_street_prefx": (1040, 1049),
    "situs_street": (1050, 1099),
    "situs_street_suffix": (1100, 1109),
    "situs_unit": (4475, 4479),
    "situs_city": (1110, 1139),
    "situs_zip": (1140, 1149),
    "market_value": (4214, 4227),
    "deed_dt": (2034, 2058),
    "legal_acreage": (1660, 1675),
    "land_acres": (2772, 2791),
}
PROTECTED_FLAGS = {
    "py_confidential_flag": 990,
    "py_address_suppress_flag": 991,
    "jan1_confidential_flag": 2569,
    "jan1_address_suppress_flag": 2570,
    "appr_confidential_flag": 4859,
    "appr_address_suppress_flag": 4860,
}
SHORTEST_LINE = 4860
ROLL_YEAR = 2026
COLUMNS = ["situs_address", "market_value", "deed_date", "acreage"]


def get(line, name):
    first, last = FIELDS[name]
    return line[first - 1 : last].strip()


def is_protected(line):
    # Anything but a clear "F" (or blank) counts as protected.
    return any(line[p - 1].strip() not in ("", "F") for p in PROTECTED_FLAGS.values())


def number(text):
    try:
        return float(text or 0)
    except ValueError:
        return 0.0


def acres(line):
    """The layout says legal_acreage has 4 decimals; land_acres is the backup."""
    for name in ("legal_acreage", "land_acres"):
        text = get(line, name)
        value = number(text) if "." in text else number(text) / 10000
        if value > 0:
            return f"{value:.4f}"
    return ""


def iso_date(text):
    for form in ("%m-%d-%Y", "%m/%d/%Y", "%Y-%m-%d"):
        try:
            day = datetime.strptime(text[:10].strip(), form).date()
            # The roll has a few typing mistakes, such as the year 3202.
            return day.isoformat() if 1900 <= day.year <= ROLL_YEAR else ""
        except ValueError:
            pass
    return ""


def address(line):
    parts = [get(line, n) for n in ("situs_num", "situs_street_prefx", "situs_street", "situs_street_suffix")]
    street = " ".join(p for p in parts if p)
    if get(line, "situs_unit"):
        street += f" UNIT {get(line, 'situs_unit')}"
    return ", ".join(p for p in (street, get(line, "situs_city"), get(line, "situs_zip")[:5]) if p)


def slim(lines):
    """Return (rows, counts). One row per property, even if it has several owners."""
    counts, rows, protected = Counter(), {}, set()
    for line in lines:
        line = line.rstrip("\r\n")
        counts["rows in file"] += 1
        if len(line) < SHORTEST_LINE:
            counts["skipped: line too short"] += 1
            continue
        prop_id = get(line, "prop_id")
        if is_protected(line):
            counts["rows marked protected"] += 1
            protected.add(prop_id)
            continue
        if get(line, "prop_type_cd") != "R":
            counts["skipped: not real estate"] += 1
            continue
        if not get(line, "situs_num").strip("0") or not get(line, "situs_street"):
            counts["skipped: no street address"] += 1
            continue
        if prop_id in rows:
            counts["skipped: another owner of the same property"] += 1
            continue
        rows[prop_id] = [address(line), int(number(get(line, "market_value"))), iso_date(get(line, "deed_dt")), acres(line)]
    for prop_id in protected:
        if rows.pop(prop_id, None):
            counts["removed: a co-owner is protected"] += 1
    counts["properties written"] = len(rows)
    counts["with no deed date"] = sum(not r[2] for r in rows.values())
    counts["with no value"] = sum(not r[1] for r in rows.values())
    return list(rows.values()), counts


def open_roll(path):
    if zipfile.is_zipfile(path):
        roll = zipfile.ZipFile(path)
        names = [n for n in roll.namelist() if n.upper().endswith(("APPRAISAL_INFO.TXT", "PROP.TXT"))]
        if len(names) != 1:
            sys.exit(f"Expected one property file in the zip, found {len(names)}")
        return io.TextIOWrapper(roll.open(names[0]), encoding="latin-1", newline="\n")
    return open(path, encoding="latin-1", newline="\n")


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    out = Path(sys.argv[2]).resolve()
    if any((folder / ".git").exists() for folder in out.parents):
        sys.exit("Save the output outside the project: it lists real addresses.")
    with open_roll(sys.argv[1]) as lines:
        rows, counts = slim(lines)
    with open(out, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(COLUMNS)
        writer.writerows(rows)
    for name, count in counts.items():
        print(f"{count:>10,}  {name}")


if __name__ == "__main__":
    main()
