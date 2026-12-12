"""Runs every test file against the Python back end and says what passed.

From the repo root:   backend/.venv/bin/python docs/flex-video/test-files/check.py
(Windows:  backend\\.venv\\Scripts\\python docs\\flex-video\\test-files\\check.py)

Every donor here is invented. Each case swaps one file into a clean set of three.
"""
import sys
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "backend"))

from data.files import read_files  # noqa: E402
from logic.engine import analyze  # noqa: E402


def load(**swap):
    files = {"donors": "base/donors.csv", "gifts": "base/gifts.csv", "contacts": "base/contacts.csv", **swap}
    return read_files([(name, (HERE / name).read_bytes()) for name in files.values() if name])


def total(data, donor="T001"):
    return sum(g["amount"] for g in data.gifts if g["constituent_id"] == donor)


def donor(data, cid):
    return next(d for d in data.donors if d["constituent_id"] == cid)


def listed(data):
    return {d["constituent_id"] for d in analyze(data, {}, with_model=False)["lists"]["all"]}


def warned(data, *words):
    text = " ".join(data.warnings).lower()
    return bool(text) and all(w in text for w in words)


CLEAN = 450.0  # T001 gave $200 and $250
CASES = [
    ("Clean set", {}, lambda d: (len(d.gifts), total(d), d.warnings) == (9, CLEAN, []) and "T004" not in listed(d)),
    ("Columns in another order, plus extra ones", {"gifts": "gifts-other-order-extra-columns.csv"}, lambda d: (len(d.gifts), total(d)) == (9, CLEAN)),
    ("Amount column missing: says so", {"gifts": "gifts-missing-amount-column.csv"}, lambda d: warned(d, "amount") and listed(d) is not None),
    ("Blank amounts and dates: left out and said so", {"gifts": "gifts-blank-amounts-and-dates.csv"}, lambda d: total(d) == CLEAN and warned(d, "2 row")),
    ("US dates and dollar signs", {"gifts": "gifts-us-dates-and-dollars.csv"}, lambda d: (len(d.gifts), total(d)) == (9, CLEAN)),
    ("Every gift listed twice: counted once", {"gifts": "gifts-every-row-twice.csv"}, lambda d: total(d) == CLEAN),
    ("Refund: not counted as a gift, and said so", {"gifts": "gifts-refund.csv"}, lambda d: total(d) <= CLEAN and d.warnings != []),
    ("Date typo (2062): not taken as the latest gift", {"gifts": "gifts-date-typo-2062.csv"}, lambda d: d.latest_gift_date == "2026-12-01"),
    ("Title rows above the headings: read, or says so", {"gifts": "gifts-title-rows-on-top.csv"}, lambda d: len(d.gifts) == 9 or warned(d, "title-rows")),
    ("Headings with spaces (Gift Date): read, or says so", {"gifts": "gifts-spaced-headings.csv"}, lambda d: len(d.gifts) == 9 or warned(d, "spaced-headings")),
    ("Blank contact details are unknown; blank consent means do not ask", {"donors": "donors-blank-contact-and-consent.csv"},
     lambda d: donor(d, "T001")["has_phone"] is None and "T002" not in listed(d)),
    ("Donor listed twice, one says do not solicit: not asked", {"donors": "donors-listed-twice-one-says-do-not-solicit.csv"}, lambda d: len(d.donors) == 6 and "T001" not in listed(d)),
    ("Accented name saved by older Excel: readable", {"donors": "donors-accents-saved-by-old-excel.csv"}, lambda d: donor(d, "T001")["display_name"].startswith("José Núñez")),
    ("Donor file with headings only: says so", {"donors": "donors-headings-only.csv"}, lambda d: d.warnings != []),
    ("Wrong file: says so, no crash", {"donors": "wrong-file.csv"}, lambda d: warned(d, "not recognised") and listed(d) == set()),
    ("Not really an Excel file: says so, no crash", {"gifts": "not-really-excel.xlsx"}, lambda d: warned(d, "could not be opened") and listed(d) is not None),
    ("Excel workbook with three sheets", {"donors": "all-in-one-workbook.xlsx", "gifts": None, "contacts": None}, lambda d: (len(d.donors), len(d.gifts), total(d), d.warnings) == (6, 9, CLEAN, [])),
]


def main() -> int:
    failed = 0
    for name, swap, ok in CASES:
        data, note = None, ""
        try:
            data = load(**swap)
            passed = bool(ok(data))
        except Exception as error:  # a crash is a failure, not the end of the run
            passed, note = False, f"  crashed: {type(error).__name__}: {error}"
        failed += not passed
        print(f"{'PASS' if passed else 'FAIL'}  {name}{note}")
        if data is not None and data.warnings:
            print(f"        it said: {data.warnings[0]}")
    print(f"\n{len(CASES) - failed} of {len(CASES)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
