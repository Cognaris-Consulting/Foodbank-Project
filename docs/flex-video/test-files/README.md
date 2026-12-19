# Test files

**Every donor here is invented.** There are four kinds of test:

1. **`correct/` and `incorrect/`**: the same 40 donors twice, once clean and once with 29 mistakes. Start here.
2. **[`crm-export/`](crm-export/README.md)**: the same donors, laid out like an export from a donor system. **The tool cannot read these yet.**
3. **`drag-in/`**: one Excel workbook per test, with donors, gifts and contacts on separate sheets and the rows in no order. Drop one on the board and it should sort everything itself. The clean and messy ones work today. The one that "breaks the board" has a gift dated 2062: the whole board moves to 2062, every chance drops to 0%, and it stays that way until the back end restarts. `Donor system export (old Excel format).xls` is the clean one saved in the old Excel format, which is what Raiser's Edge exports; `node scripts/make-old-excel-export.mjs` remakes it.
4. **The single files below**: one problem each.

**Assigned to:** "Maria T.", "Tom R.", "Priya S." and "Sam K." are invented staff for the demo video, spread across the 40 donors by a seeded rule (8 are left with nobody), the same for each donor ID in every file.
To redo it: `backend/.venv/bin/python docs/flex-video/test-files/assign_staff.py`, then `node scripts/make-old-excel-export.mjs`. Only the assigned-to column changes.

## Correct and incorrect sets

Each folder has `donors.csv`, `gifts.csv` and `contacts.csv`, ready to drop on the board together. `incorrect/LIST-OF-MISTAKES.csv` says what is wrong in each place and what should happen. Don't drop that file on the board.

The real giving is the same in both, so **if every mistake is handled well, each donor has the same total in both sets.**

    backend/.venv/bin/python docs/flex-video/test-files/check_sets.py

Refunds (mistake 21): since December 16, 2026 a refund is kept as a negative "refund" row and taken off that donor's giving, never counted as a gift, and the warnings say so. The check compares gifts received (refund rows apart) and checks the refund is there and reported. Run on December 16, 2026 on branch `orchestrator/desktop-app-and-saving`: **21 of 21 checks passed.**

Run on December 12, 2026, on `main` at e38b877: **16 of 21 checks passed.** What failed:

| Mistake | What happens now |
|---|---|
| 26. Contact type holds a name, phone number and address | All of it is copied into the file for Claude |
| 22. Gift dated 2062 | Counted, and it becomes the latest gift date |
| 27. Contact dated 2062 | Kept |
| 6. Text in the phone and email columns | Offered as contact details: "call after 5" |
| 8. Donor ID in lower case | The donor loses all their gifts. There is a warning, but it doesn't say who |

The last check, "every donor's total is the same", fails because of 8 and 22.

# Messy test files

Small files that are wrong on purpose, to see what the tool does with a messy export. **Every donor is invented** (T001 to T006). Don't use them in the demo.

Run them all against the Python back end, from the repo root:

    backend/.venv/bin/python docs/flex-video/test-files/check.py

On Windows: `backend\.venv\Scripts\python docs\flex-video\test-files\check.py`

Each test starts with the three clean files in `base/` and swaps in one messy file. To try one on the board, drop it in with the other `base/` files.

## What should happen, and what did

Run on December 12, 2026, on `main` at 0355237: **13 of 17 passed.**

| File | Should | Result |
|---|---|---|
| `base/` (all three) | Load with no warnings | Pass |
| `gifts-other-order-extra-columns.csv` | Load normally | Pass |
| `gifts-missing-amount-column.csv` | Say the amount column is missing | Pass |
| `gifts-blank-amounts-and-dates.csv` | Leave those rows out and say so | Pass |
| `gifts-us-dates-and-dollars.csv` | Read `12/12/2025` and `$1,250.00` | Pass |
| `gifts-every-row-twice.csv` | Count each gift once | **Fail:** every total doubles, with no message |
| `gifts-refund.csv` | Not count a refund as a gift, take it off the donor's giving, and say so | Pass, but it says the row "could not be read" (December 12; since December 16 the refund is read and netted) |
| `gifts-date-typo-2062.csv` | Not treat 2062 as the latest gift | **Fail:** latest gift becomes January 5, 2062 |
| `gifts-title-rows-on-top.csv` | Load, or say why not | Pass: says it was not recognised |
| `gifts-spaced-headings.csv` | Load, or say why not | Pass: says it was not recognised |
| `donors-blank-contact-and-consent.csv` | Blank phone is unknown; blank consent means don't ask | Pass |
| `donors-listed-twice-one-says-do-not-solicit.csv` | Not ask that donor | Pass |
| `donors-accents-saved-by-old-excel.csv` | Show José Núñez correctly | **Fail:** the accented letters are garbled |
| `donors-headings-only.csv` | Say there are no donors | **Fail:** no message |
| `wrong-file.csv` | Say it wasn't recognised | Pass |
| `not-really-excel.xlsx` | Say it couldn't be opened | Pass |
| `all-in-one-workbook.xlsx` | Read all three sheets | Pass |

## Worth knowing

The two "not recognised" cases are safe, but real exports often have headings like "Gift Date" or a title above the headings. Nobody on the team has seen a real Raiser's Edge export yet, so ask the food bank what their headings look like.
