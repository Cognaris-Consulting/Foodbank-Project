"""Can the back end read files that look like a donor system's export?

From the repo root:   backend/.venv/bin/python docs/flex-video/test-files/crm-export/check_crm.py
(Windows:  backend\\.venv\\Scripts\\python docs\\flex-video\\test-files\\crm-export\\check_crm.py)

It loads crm-export/correct as it is, then again with HEADINGS and VALUES below applied, and compares both
with test-files/correct. The second result shows the mapping is right, so it can be copied into the back end.
"""
import csv
import io
import sys
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[3] / "backend"))

from data.files import read_files  # noqa: E402

HEADINGS = {
    "Constituent ID": "constituent_id", "Name": "display_name", "Constituent Code": "constituent_type",
    "Phone Number": "phone", "Email Address": "email", "Solicit Codes": "do_not_solicit", "Assigned Solicitor": "assigned_to",
    "Recurring Gift Status": "monthly_status", "Recurring Gift Amount": "monthly_amount",
    "Volunteer Hours (Last 12 Months)": "volunteer_hours_last_12_mo", "Events Attended": "events_attended",
    "Gift ID": "gift_id", "Gift Date": "gift_date", "Gift Amount": "amount", "Gift Type": "gift_type", "Payment Method": "payment_method",
    "Fund ID": "fund", "Appeal ID": "appeal_code", "Acknowledge Status": "acknowledged", "Acknowledge Date": "acknowledged_on",
    "Action Date": "date", "Action Category": "contact_type", "Action Status": "outcome", "Solicitor Name": "staff_role",
}
VALUES = {
    "constituent_type": {"Church/Civic Organization": "Faith or civic group"},
    "gift_type": {"Cash": "One-time", "Recurring Gift Pay-Cash": "Recurring", "Gift-in-Kind": "In-kind"},
    "acknowledged": {"Acknowledged": "yes", "Not Acknowledged": "no"},
}


def value(column, text):
    if column == "do_not_solicit":  # in a donor system, an empty solicit code means it is fine to ask
        return "yes" if "do not solicit" in text.lower() else "no"
    return VALUES.get(column, {}).get(text, text)


def convert(content):
    rows = list(csv.reader(io.StringIO(content.decode("utf-8-sig"))))
    header = [HEADINGS.get(h, h) for h in rows[0]]
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(header)
    writer.writerows([[value(c, v) for c, v in zip(header, row)] for row in rows[1:]])
    return out.getvalue().encode("utf-8")


def load(folder, change=lambda content: content):
    return read_files([(p.name, change(p.read_bytes())) for p in sorted(folder.glob("*.csv")) if "MISTAKES" not in p.name])


def totals(data):
    result = {}
    for gift in data.gifts:
        result[gift["constituent_id"]] = round(result.get(gift["constituent_id"], 0) + gift["amount"], 2)
    return result


def main() -> int:
    clean = load(HERE.parent / "correct")
    as_is, mapped = load(HERE / "correct"), load(HERE / "correct", convert)

    def matches(data):
        ask = {d["constituent_id"]: d["do_not_solicit"] for d in data.donors}
        return totals(data) == totals(clean) and len(data.contacts) == len(clean.contacts) and ask == {d["constituent_id"]: d["do_not_solicit"] for d in clean.donors}

    ok = matches(as_is)
    print(f"{'PASS' if ok else 'FAIL'}  The back end reads the export as it is: {len(as_is.donors)} donors, {len(as_is.gifts)} gifts, {len(as_is.contacts)} contacts")
    for line in [] if ok else as_is.warnings[:3]:
        print(f"        it said: {line}")
    print(f"{'PASS' if matches(mapped) else 'FAIL'}  With the mapping in this file: {len(mapped.donors)} donors, {len(mapped.gifts)} gifts, {len(mapped.contacts)} contacts, same totals as the clean set")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
