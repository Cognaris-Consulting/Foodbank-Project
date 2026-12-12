// Makes "Donor system export (old Excel format).xls" for the video and for testing: the same INVENTED donors,
// gifts and contacts as "Donor system export.xlsx" beside it, saved in the old binary Excel format (.xls, BIFF8),
// which is the format the food bank's Raiser's Edge export comes in. One workbook, three sheets:
// Constituents, Gifts and Actions.
//
// Like a real export, dates are date cells and money and hours are number cells; IDs, ZIP codes and phone
// numbers stay text. Names are invented, emails are @example.org and phones are in the 555-01xx range.
//
// Run from the repo root: node scripts/make-old-excel-export.mjs
import { readFileSync, writeFileSync } from "node:fs";
import * as XLSX from "xlsx";

const FOLDER = "docs/flex-video/test-files/drag-in";
const SOURCE = `${FOLDER}/Donor system export.xlsx`;
const TARGET = `${FOLDER}/Donor system export (old Excel format).xls`;

const DATE_COLUMNS = /^(gift_date|acknowledged_on|date)$/;
const NUMBER_COLUMNS = /^(amount|monthly_amount|volunteer_hours_last_12_mo)$/;

/**
 * "11/5/2026" -> a date cell: Excel's day number, shown as a date. Written as the number itself, not as a
 * JavaScript date, so the file comes out the same whatever time zone this script runs in.
 */
function toDate(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const day = (Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2])) - Date.UTC(1899, 11, 30)) / 86_400_000;
  return { t: "n", v: day, z: "m/d/yyyy" };
}

/** "$1,250.00" -> 1250. Anything else stays as it was. */
function toNumber(text) {
  const t = text.replace(/[$,\s]/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

const source = XLSX.read(readFileSync(SOURCE), { type: "buffer" });
const book = XLSX.utils.book_new();
for (const name of source.SheetNames) {
  const [header, ...rows] = XLSX.utils.sheet_to_json(source.Sheets[name], { header: 1, raw: false, defval: "" });
  const typed = rows.map((row) =>
    row.map((cell, i) => {
      const text = String(cell);
      if (DATE_COLUMNS.test(header[i])) return toDate(text) ?? text;
      if (NUMBER_COLUMNS.test(header[i])) return toNumber(text) ?? text;
      return text;
    }),
  );
  const sheet = XLSX.utils.aoa_to_sheet([header, ...typed]);
  // Show gift amounts as dollars, as the export would. The cell still holds a plain number.
  for (const [address, cell] of Object.entries(sheet)) {
    if (!address.startsWith("!") && cell.t === "n" && /amount$/.test(header[XLSX.utils.decode_cell(address).c])) cell.z = '"$"#,##0.00';
  }
  XLSX.utils.book_append_sheet(book, sheet, name);
}
writeFileSync(TARGET, XLSX.write(book, { type: "buffer", bookType: "biff8" }));
console.log(`Wrote ${TARGET}: sheets ${book.SheetNames.join(", ")}.`);
