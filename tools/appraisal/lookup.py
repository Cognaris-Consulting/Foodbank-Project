#!/usr/bin/env python3
"""Turn one street address into the bands the capacity file uses.

    python3 tools/appraisal/lookup.py SLIM.csv "1 Food for Life Way" 77385

Runs on the laptop and sends nothing anywhere. Shows bands, never exact values.
"""
import csv
import re
import sys
from datetime import date

AS_OF = date(2026, 12, 11)
SHORT = {
    "STREET": "ST", "ROAD": "RD", "DRIVE": "DR", "LANE": "LN", "COURT": "CT", "CIRCLE": "CIR",
    "AVENUE": "AVE", "BOULEVARD": "BLVD", "PLACE": "PL", "TRAIL": "TRL", "PARKWAY": "PKWY",
    "TERRACE": "TER", "HIGHWAY": "HWY", "NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W",
    "APARTMENT": "UNIT", "APT": "UNIT", "SUITE": "UNIT", "STE": "UNIT",
}


def normal(street):
    words = re.sub(r"[^A-Z0-9 ]", " ", street.upper()).split()
    return " ".join(SHORT.get(w, w) for w in words)


def value_band(value):
    if value <= 0:
        return ""
    for limit, band in ((200_000, "under_200k"), (400_000, "200k_400k"), (700_000, "400k_700k"),
                        (1_000_000, "700k_1m"), (2_000_000, "1m_2m")):
        if value < limit:
            return band
    return "2m_plus"


def years_band(deed_date, as_of=AS_OF):
    if not deed_date:
        return ""
    years = (as_of - date.fromisoformat(deed_date)).days / 365.25
    for limit, band in ((3, "under_3"), (10, "3_9"), (20, "10_19")):
        if years < limit:
            return band
    return "20_plus"


def lookup(rows, street, zip_code):
    """Exact match on street, and on ZIP where the county lists one."""
    found, want = [], normal(street)
    for row in rows:
        parts = row["situs_address"].split(", ")
        listed = parts[-1] if re.fullmatch(r"\d{5}", parts[-1]) else ""
        if normal(parts[0]) == want and listed in ("", zip_code):
            found.append((row, listed))
    if len(found) != 1:
        return {"matches": len(found), "match_confidence": "low" if found else ""}
    row, listed = found[0]
    return {
        "matches": 1,
        "match_confidence": "high" if listed else "medium",
        "home_value_band": value_band(int(row["market_value"])),
        "years_in_home_band": years_band(row["deed_date"]),
        "large_land": "" if not row["acreage"] else "yes" if float(row["acreage"]) >= 10 else "no",
    }


def main():
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    with open(sys.argv[1], newline="", encoding="utf-8") as f:
        for name, value in lookup(csv.DictReader(f), sys.argv[2], sys.argv[3]).items():
            print(f"{name}: {value or 'unknown'}")


if __name__ == "__main__":
    main()
