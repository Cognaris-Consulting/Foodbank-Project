"""Assigns four INVENTED staff members to the invented test donors, so the board's "Assigned to" menu has
something to show in the demo video.

"Maria T.", "Tom R.", "Priya S." and "Sam K." are made up for the demo. They are not real people.

The rule is seeded, so every run gives the same answer, and the same donor ID gets the same name in every file.
Donors who already have a value in the assigned-to column (the two foundations, which the board leaves off)
keep it.
Of the other 38, Maria gets 9, Tom 8, Priya 7 and Sam 6; the last 8 stay blank so "Nobody yet" still shows.

Only the assigned-to cell of each donor row changes. Every other cell, the row order (the messy files are
out of order on purpose), the sheets and the planted mistakes stay as they are. In the workbooks, openpyxl
finds the cells, and the new values are written into the sheet's XML directly: saving through openpyxl would
drop the empty text cells the files were made with, so every other part of each workbook is copied byte for
byte. A row with no donor ID is left
blank. IDs with spaces or in lower case (planted mistakes) are matched after trimming and upper-casing, and
the ID cell itself is not touched.

Run from the repo root, with the back end's Python (it has openpyxl), then remake the old-format .xls,
which is built from the clean workbook:

    backend/.venv/bin/python docs/flex-video/test-files/assign_staff.py
    node scripts/make-old-excel-export.mjs
"""

from __future__ import annotations

import csv
import io
import posixpath
import random
import re
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

import openpyxl

HERE = Path(__file__).resolve().parent
SEED = 3  # chosen so that each of the four has at least two cards in To contact on the clean workbook
STAFF = [("Maria T.", 9), ("Tom R.", 8), ("Priya S.", 7), ("Sam K.", 6)]
OURS = {name for name, _ in STAFF}

CSV_FILES = [  # (file, heading of the assigned-to column)
    ("correct/donors.csv", "assigned_to"),
    ("incorrect/donors.csv", "assigned_to"),
    ("crm-export/correct/Constituents Export.csv", "Assigned Solicitor"),
    ("crm-export/incorrect/Constituents Export.csv", "Assigned Solicitor"),
]
XLSX_FILES = [  # (file, sheet, heading of the ID column, heading of the assigned-to column)
    ("drag-in/Donor system export.xlsx", "Constituents", "constituent_id", "assigned_to"),
    ("drag-in/Donor system export (messy).xlsx", "Constituents", "constituent_id", "assigned_to"),
    ("drag-in/Donor system export (breaks the board).xlsx", "Constituents", "constituent_id", "assigned_to"),
    ("crm-export/correct/All three in one workbook.xlsx", "Constituents Export", "Constituent ID", "Assigned Solicitor"),
]


def assignment() -> dict[str, str]:
    """Donor ID -> invented staff name, from the clean donor file. Donors left out of it stay as they are."""
    with open(HERE / "correct/donors.csv", newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    open_ids = sorted(r["constituent_id"] for r in rows if (r["assigned_to"] or "") in ("", *OURS))
    random.Random(SEED).shuffle(open_ids)
    result: dict[str, str] = {}
    i = 0
    for name, count in STAFF:
        for donor_id in open_ids[i : i + count]:
            result[donor_id] = name
        i += count
    for donor_id in open_ids[i:]:
        result[donor_id] = ""
    return result


def _key(value) -> str:
    return str(value or "").strip().upper()


def _new_value(current, donor_id: str, plan: dict[str, str]):
    """The new cell value, or `current` when this row is not ours to change."""
    if donor_id not in plan or str(current or "") not in ("", *OURS):
        return current
    return plan[donor_id]


def do_csv(rel: str, heading: str, plan: dict[str, str]) -> int:
    path = HERE / rel
    raw = path.read_bytes()
    bom = raw.startswith(b"\xef\xbb\xbf")
    text = raw.decode("utf-8-sig")
    newline = "\r\n" if "\r\n" in text else "\n"
    rows = list(csv.reader(io.StringIO(text, newline="")))
    out = io.StringIO(newline="")
    csv.writer(out, lineterminator=newline).writerows(rows)
    if out.getvalue() != text:
        raise SystemExit(f"{rel}: writing it back unchanged would alter it; not touching it")
    header = rows[0]
    id_col, col = 0, header.index(heading)
    changed = 0
    for row in rows[1:]:
        if len(row) <= col:
            continue
        new = _new_value(row[col], _key(row[id_col]), plan)
        if new != row[col]:
            row[col], changed = new, changed + 1
    out = io.StringIO(newline="")
    csv.writer(out, lineterminator=newline).writerows(rows)
    path.write_bytes((b"\xef\xbb\xbf" if bom else b"") + out.getvalue().encode("utf-8"))
    return changed


def _sheet_part(z: zipfile.ZipFile, sheet: str) -> str:
    """The path inside the workbook of the named sheet's XML."""
    book = z.read("xl/workbook.xml").decode("utf-8")
    rid = re.search(rf'<sheet [^>]*name="{re.escape(escape(sheet))}"[^>]*r:id="([^"]+)"', book)[1]
    rels = z.read("xl/_rels/workbook.xml.rels").decode("utf-8")
    target = re.search(rf'<Relationship [^>]*Id="{rid}"[^>]*/>', rels)[0]
    target = re.search(r'Target="([^"]+)"', target)[1]
    return target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("xl", target))


def _set_cell(xml: str, ref: str, value: str) -> str:
    """Replaces one cell in a sheet's XML with an inline-text cell (an empty one for a blank), keeping its style."""
    pattern = re.compile(rf'<c r="{ref}"(?P<attrs>(?: [^>]*?)?)\s*(?:/>|>.*?</c>)', re.S)
    m = pattern.search(xml)
    if not m:
        raise SystemExit(f"cell {ref} not found")
    style = re.search(r' s="\d+"', m["attrs"])
    head = f'<c r="{ref}"{style[0] if style else ""} t="inlineStr"'
    cell = f"{head} />" if not value else f"{head}><is><t>{escape(value)}</t></is></c>"
    return xml[: m.start()] + cell + xml[m.end() :]


def do_xlsx(rel: str, sheet: str, id_heading: str, heading: str, plan: dict[str, str]) -> int:
    path = HERE / rel
    ws = openpyxl.load_workbook(path)[sheet]
    header = [c.value for c in ws[1]]
    id_col, col = header.index(id_heading) + 1, header.index(heading) + 1
    edits: dict[str, str] = {}
    for r in range(2, ws.max_row + 1):
        cell = ws.cell(r, col)
        new = _new_value(cell.value, _key(ws.cell(r, id_col).value), plan)
        if (new or None) != cell.value:
            edits[cell.coordinate] = new or ""
    if not edits:
        return 0
    with zipfile.ZipFile(path) as z:
        part = _sheet_part(z, sheet)
        items = [(info, z.read(info.filename)) for info in z.infolist()]
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for info, data in items:
            if info.filename == part:
                xml = data.decode("utf-8")
                for ref, value in edits.items():
                    xml = _set_cell(xml, ref, value)
                data = xml.encode("utf-8")
            z.writestr(info, data)
    path.write_bytes(out.getvalue())
    return len(edits)


def main() -> None:
    plan = assignment()
    for name, _ in STAFF:
        print(f"{name}: {', '.join(sorted(k for k, v in plan.items() if v == name))}")
    print(f"Nobody: {', '.join(sorted(k for k, v in plan.items() if not v))}")
    for rel, heading in CSV_FILES:
        print(f"{rel}: {do_csv(rel, heading, plan)} cells changed")
    for rel, sheet, id_heading, heading in XLSX_FILES:
        print(f"{rel}: {do_xlsx(rel, sheet, id_heading, heading, plan)} cells changed")
    print("Now remake the old-format .xls: node scripts/make-old-excel-export.mjs")


if __name__ == "__main__":
    main()
