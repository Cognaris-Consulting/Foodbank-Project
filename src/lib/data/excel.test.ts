// Excel in and out, checked against the same sample files as the CSV path.
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { describe, expect, test } from "vitest";
import { parseCsv, readFiles, thisWeekFile } from "@/lib/data";
import { buildCallLists } from "@/lib/logic";
import { csvToWorkbookBytes, workbookToTextFiles } from "./excel";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "p2_appeals.csv", "capacity_invented.csv"];
const csvFiles = names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") }));
const fromCsv = readFiles(csvFiles);

/** Builds a workbook the way Excel would hold the export: real date cells and real number cells. */
function asWorkbook(text: string, bookType: "xlsx" | "xlsm"): Uint8Array {
  const table = parseCsv(text);
  const rows = table.rows.map((row) =>
    row.map((cell, i) => {
      if (/date|^starts$/.test(table.header[i]) && /^\d{4}-\d{2}-\d{2}$/.test(cell)) return new Date(cell + "T00:00:00Z");
      if (/amount|hours|count/.test(table.header[i]) && /^\d+(\.\d+)?$/.test(cell)) return Number(cell);
      return cell;
    }),
  );
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([table.header, ...rows], { cellDates: true }), "Export");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType }) as ArrayBuffer);
}

describe("reading Excel", () => {
  for (const bookType of ["xlsx", "xlsm"] as const) {
    test(`${bookType} workbooks give the same data and the same list as the CSV files`, () => {
      const files = csvFiles.flatMap((f) => workbookToTextFiles(asWorkbook(f.text, bookType), f.name.replace(".csv", "." + bookType)));
      const fromExcel = readFiles(files);
      expect(fromExcel.warnings).toEqual([]);
      expect(fromExcel.donors).toEqual(fromCsv.donors);
      expect(fromExcel.gifts).toEqual(fromCsv.gifts);
      expect(fromExcel.contacts).toEqual(fromCsv.contacts);
      expect(buildCallLists(fromExcel).thisWeek).toEqual(buildCallLists(fromCsv).thisWeek);
    });
  }
  test("one workbook with a sheet per export works too", () => {
    const book = XLSX.utils.book_new();
    for (const f of csvFiles) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([parseCsv(f.text).header, ...parseCsv(f.text).rows]), f.name.slice(3, 20));
    const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const data = readFiles(workbookToTextFiles(bytes, "everything.xlsx"));
    expect([data.donors.length, data.gifts.length, data.contacts.length, data.capacity.length]).toEqual([906, 3021, 675, 906]);
  });
  test("a file that is not a workbook is reported, not crashed on", () => {
    expect(readFiles(workbookToTextFiles(new TextEncoder().encode("not a workbook"), "x.xlsx")).warnings.length).toBeGreaterThan(0);
  });
});

describe("writing Excel", () => {
  test("the staff list comes back with the same rows, IDs as text and amounts as numbers", () => {
    const file = thisWeekFile(buildCallLists(fromCsv));
    const book = XLSX.read(csvToWorkbookBytes(file.content, "List"), { type: "array" });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets["List"]);
    const csvRows = parseCsv(file.content).rows;
    expect(rows.length).toBe(csvRows.length);
    expect(rows.map((r) => r.constituent_id)).toEqual(csvRows.map((r) => r[2]));
    const scored = rows.find((r) => r.list === "To contact")!;
    expect(typeof scored.yearly_value).toBe("number");
    expect(typeof scored.constituent_id).toBe("string");
  });
  test("a cell that looks like a formula is written as text, never as a formula", () => {
    const bytes = csvToWorkbookBytes('"notes","id"\r\n"\'=HYPERLINK(""http://x"")","007"\r\n', "List");
    const sheet = XLSX.read(bytes, { type: "array" }).Sheets["List"];
    expect(sheet.A2.t).toBe("s");
    expect(sheet.A2.f).toBeUndefined();
    expect(sheet.A2.v).toBe('=HYPERLINK("http://x")');
    expect(sheet.B2.v).toBe("007"); // leading zeros kept
  });
});
