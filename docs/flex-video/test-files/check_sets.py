"""Compares the correct and incorrect sets in the Python back end.

From the repo root:   backend/.venv/bin/python docs/flex-video/test-files/check_sets.py
(Windows:  backend\\.venv\\Scripts\\python docs\\flex-video\\test-files\\check_sets.py)

Both sets hold the same invented donors and the same real giving, so a careful reader gets the same totals from both.
The numbers match incorrect/LIST-OF-MISTAKES.csv.
"""
import sys
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "backend"))

from data import exports  # noqa: E402
from data.files import read_files  # noqa: E402
from logic.engine import analyze  # noqa: E402


def load(folder):
    return read_files([(n, (HERE / folder / n).read_bytes()) for n in ("donors.csv", "gifts.csv", "contacts.csv")])


good, bad = load("correct"), load("incorrect")
good_lists, bad_lists = (analyze(d, {}, with_model=False)["lists"] for d in (good, bad))
said = " ".join(bad.warnings).lower()


def total(data, cid):
    """Gifts received. A refund row is kept apart (kind "refund", negative amount) and is not a gift."""
    return round(sum(g["amount"] for g in data.gifts if g["constituent_id"].strip().upper() == cid and g.get("kind") != "refund"), 2)


def refunded(data, cid):
    return round(sum(g["amount"] for g in data.gifts if g["constituent_id"].strip().upper() == cid and g.get("kind") == "refund"), 2)


def same(cid):
    return total(good, cid) == total(bad, cid)


def donor(cid):
    return next((d for d in bad.donors if d["constituent_id"].strip().upper() == cid), None)


def listed(lists, cid):
    return any(r["constituent_id"].strip().upper() == cid for r in lists["all"])


def claude_file():
    return exports.file_for_claude(bad_lists, bad.donors)["content"].decode("utf-8")


CHECKS = [
    ("Correct set: loads with no warnings", lambda: good.warnings == [] and len(good.donors) == 40),
    ("Correct set: do-not-solicit donors are not listed", lambda: not listed(good_lists, "T0010") and not listed(good_lists, "T0024")),
    ("1-2  Blank or unclear consent: not asked", lambda: not listed(bad_lists, "T0002") and not listed(bad_lists, "T0003")),
    ("3    Misspelled type: donor kept", lambda: donor("T0004") is not None),
    ("4    Negative volunteer hours: no score below zero", lambda: all((r.get("likelihood") or 0) >= 0 and r["priority"] >= 0 for r in bad_lists["all"])),
    ("5    Blank name: donor kept", lambda: donor("T0008") is not None),
    ("6    Text in phone and email: not offered as contact details", lambda: not donor("T0009")["phone"] and not donor("T0009")["email"]),
    ("7    Spaces around an ID: gifts still match", lambda: same("T0011")),
    ("8    Lower-case ID: gifts still match, or it warns", lambda: same("T0012") or "not in the donor file" in said),
    ("9    Donor listed twice, one says do not solicit: not asked", lambda: not listed(bad_lists, "T0014")),
    ("11-13 US date, dollar sign, comma: read correctly", lambda: same("T0001") and same("T0004") and same("T0033")),
    ("15   Same gift twice: counted once", lambda: same("T0005")),
    ("16   Same gift ID, two amounts: warns", lambda: same("T0010") and "gift" in said and ("more than once" in said or "disagree" in said or "twice" in said)),
    ("17-20 Impossible or blank dates and amounts: left out", lambda: same("T0013") and same("T0015") and "could not be read" in said),
    # The rule changed in December 2026: a refund is kept as a negative "refund" row and taken off the donor's
    # giving (netted), never counted as a gift, and the warnings say so.
    ("21   Refund: not counted as a gift, taken off giving, said", lambda: same("T0016") and refunded(bad, "T0016") == -100.0
     and refunded(good, "T0016") == 0 and "refund" in said),
    ("22   Gift dated 2062: left out", lambda: same("T0017") and bad.latest_gift_date == good.latest_gift_date),
    ("23-24 Gift with no known donor: left out", lambda: "not in the donor file" in said),
    ("25   Blank 'acknowledged': not listed as needing thanks", lambda: all(t["constituent_id"] != "T0021" for t in bad_lists["thankFirst"])),
    ("26   Private details in contact type: not in the file for Claude", lambda: "555-0199" not in claude_file() and "Example Rd" not in claude_file()),
    ("27   Contact dated 2062: left out", lambda: all(c["date"] < "2027" for c in bad.contacts)),
    ("All  Every donor's total is the same in both sets", lambda: all(same(d["constituent_id"]) for d in good.donors)),
]


def main() -> int:
    failed = 0
    for name, check in CHECKS:
        try:
            passed, note = bool(check()), ""
        except Exception as error:  # a crash is a failure, not the end of the run
            passed, note = False, f"  crashed: {type(error).__name__}: {error}"
        failed += not passed
        print(f"{'PASS' if passed else 'FAIL'}  {name}{note}")
    print(f"\n{len(CHECKS) - failed} of {len(CHECKS)} passed\n\nWhat the back end says about the incorrect set:")
    for line in bad.warnings:
        print(f"  - {line}")
    print("Donors whose totals differ:", ", ".join(d["constituent_id"] for d in good.donors if not same(d["constituent_id"])) or "none")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
