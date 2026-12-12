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
| `gifts-refund.csv` | Not count a refund as a gift, and say so | Pass, but it says the row "could not be read" |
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
