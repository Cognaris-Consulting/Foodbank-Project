# CRM-style exports

The same invented donors as `../correct/` and `../incorrect/`, laid out the way a donor system such as Raiser's Edge might export them: headings with spaces, dates like `12/18/2025`, amounts like `$1,250.00`, and codes such as `Do Not Solicit`.

**We have not seen a real export from the food bank.** The headings are our best guess from common Raiser's Edge field names. Ask the food bank for a blank export with headings only, and correct these to match.

| Folder | What is in it |
|---|---|
| `correct/` | Constituents, Gifts and Actions as CSV, plus one workbook with all three |
| `incorrect/` | The same with 26 mistakes, and `LIST-OF-MISTAKES.csv` saying what should happen |

## Result

On December 12, 2026, the back end **could not read any of these files**. It says each one "was not recognised", because it looks for headings like `gift_date`.

`check_crm.py` holds a mapping that fixes this. With it applied, the correct set loads fully: 40 donors, 107 gifts, 15 contacts, and the same totals as the clean set.

    backend/.venv/bin/python docs/flex-video/test-files/crm-export/check_crm.py

## Watch out for

- **An empty solicit code means it is fine to ask.** The back end reads a blank as "do not solicit", which is right for our sample but would hide nearly every donor in a real export.
- **`No Phone Calls` is not the same as `Do Not Solicit`.** That donor can be emailed or mailed, but never called.
- **Refunds may appear in brackets**, like `($100.00)`.
- **Addresses come along** in the constituents file. They should be dropped on reading, as ZIP codes are now.
