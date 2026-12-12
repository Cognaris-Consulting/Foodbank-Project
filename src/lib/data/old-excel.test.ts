// The old Excel format (.xls), which is what the food bank's Raiser's Edge export is: one workbook,
// with the donors, gifts and contact log as sheets. The browser reads it directly; for the back end,
// which cannot open .xls, the screen sends one CSV per sheet instead (filesForEngine).
import { readFileSync, writeFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { describe, expect, test } from "vitest";
import { checkFiles, filesForEngine, parseCsv, readDroppedFiles } from "@/lib/data";

/** The sample exports as a donor system lays them out: one workbook, a sheet each, real date and number cells. */
const SHEETS: [string, string][] = [
  ["p2_constituents.csv", "Constituents"],
  ["p2_gifts.csv", "Gifts"],
  ["p2_contact_log.csv", "Actions"],
];
const tables = SHEETS.map(([file, sheet]) => ({ sheet, table: parseCsv(readFileSync(`public/sample/${file}`, "utf8")) }));

function typed(header: string[], cell: string, i: number): string | number | Date {
  if (/date|acknowledged_on/.test(header[i]) && /^\d{4}-\d{2}-\d{2}$/.test(cell)) return new Date(cell + "T00:00:00Z");
  if (/amount|hours/.test(header[i]) && /^\d+(\.\d+)?$/.test(cell)) return Number(cell);
  return cell;
}

function exportWorkbook(bookType: "xls" | "xlsx"): Uint8Array {
  const book = XLSX.utils.book_new();
  for (const { sheet, table } of tables) {
    const rows = table.rows.map((row) => row.map((cell, i) => typed(table.header, cell, i)));
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([table.header, ...rows], { cellDates: true }), sheet);
  }
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: bookType === "xls" ? "biff8" : "xlsx" }) as ArrayBuffer);
}

const xls = exportWorkbook("xls");
const xlsx = exportWorkbook("xlsx");
const asFile = (bytes: Uint8Array, name: string) => new File([bytes as BlobPart], name);

describe("an old-format .xls export", () => {
  test("is a real old-format workbook, not an .xlsx renamed", () => {
    expect(Array.from(xls.slice(0, 4))).toEqual([0xd0, 0xcf, 0x11, 0xe0]); // the old binary format's signature
    expect(Array.from(xlsx.slice(0, 2))).toEqual([0x50, 0x4b]); // .xlsx is a zip
  });

  test("loads in the browser with the same donors, gifts and contacts as the same data in .xlsx", async () => {
    const fromXls = await readDroppedFiles([asFile(xls, "Export.xls")]);
    const fromXlsx = await readDroppedFiles([asFile(xlsx, "Export.xlsx")]);
    expect(fromXls.warnings).toEqual([]);
    expect([fromXls.donors.length, fromXls.gifts.length, fromXls.contacts.length]).toEqual([906, 3021, 675]);
    expect(fromXls.donors).toEqual(fromXlsx.donors);
    expect(fromXls.gifts).toEqual(fromXlsx.gifts);
    expect(fromXls.contacts).toEqual(fromXlsx.contacts);
    expect(fromXls.files.map((f) => f.fileName)).toEqual(["Export.xls (Constituents)", "Export.xls (Gifts)", "Export.xls (Actions)"]);
    expect(checkFiles(fromXls).summary).toBe("Donors 906 · Gifts 3,021 · Contact log 675 · Capacity file not loaded (optional)");
  });

  test("goes to the back end as one CSV per sheet holding the same cell values, under the original file name", async () => {
    const sent = await filesForEngine([asFile(xls, "Export.xls")]);
    expect(sent.map((f) => f.name)).toEqual(["Export.xls (Constituents)", "Export.xls (Gifts)", "Export.xls (Actions)"]);
    for (const [i, file] of sent.entries()) {
      expect(file.type).toBe("text/csv");
      const { header, rows } = parseCsv(await file.text());
      // The sample CSVs are the values that were put in the cells: dates as YYYY-MM-DD, numbers as written.
      expect(header).toEqual(tables[i].table.header);
      const values = tables[i].table.rows.map((row) => row.map((cell, c) => typed(tables[i].table.header, cell, c)));
      expect(rows).toEqual(values.map((row, r) => row.map((value, c) => (value instanceof Date ? tables[i].table.rows[r][c] : String(value)))));
    }
  });

  test("files the back end opens itself are sent as they are", async () => {
    const files = [asFile(xlsx, "Export.xlsx"), asFile(xlsx, "Export.xlsm"), new File(["constituent_id\nC1\n"], "donors.csv")];
    const sent = await filesForEngine(files);
    expect(sent).toHaveLength(3);
    sent.forEach((file, i) => expect(file).toBe(files[i]));
  });

  test("only values cross over: a formula goes as its result, never as a formula", async () => {
    const sheet = XLSX.utils.aoa_to_sheet([["gift_id", "amount", "note"], ["G1", 0, "=HYPERLINK(\"http://x\")"]]);
    sheet.B2 = { t: "n", v: 30, f: "10+20" };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Gifts");
    const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "biff8" }) as ArrayBuffer);
    const [sent] = await filesForEngine([asFile(bytes, "x.xls")]);
    expect(parseCsv(await sent.text()).rows).toEqual([["G1", "30", '=HYPERLINK("http://x")']]);
    expect(await sent.text()).not.toContain("10+20");
  });

  test("a file that is not a spreadsheet gets a plain message, not a crash", async () => {
    for (const [name, body] of [
      ["notes.xls", "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n"],
      ["photo.xls", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1])],
      ["notes.pdf", "%PDF-1.4\n"],
    ] as const) {
      const data = await readDroppedFiles([new File([body as BlobPart], name)]);
      expect(data.warnings[0]).toBe(`"${name}" was not recognised, so it was not used. Its columns do not match a donor, gift, contact or capacity file.`);
      expect(checkFiles(data).ok).toBe(false);
      await expect(filesForEngine([new File([body as BlobPart], name)])).resolves.toBeInstanceOf(Array);
    }
  });
});

// The workbook for the video, and the exact files the screen sends the back end for it. The back end's
// tests (backend/test_backend.py) post that payload and check it ranks like the .xlsx it was made from.
const DRAG_IN = "docs/flex-video/test-files/drag-in";
const OLD = "Donor system export (old Excel format).xls";
const PAYLOAD = "backend/fixtures/old-excel-payload.json";

describe(`"${OLD}"`, () => {
  test("loads like the .xlsx it was made from", async () => {
    const old = await readDroppedFiles([asFile(new Uint8Array(readFileSync(`${DRAG_IN}/${OLD}`)), OLD)]);
    const current = await readDroppedFiles([asFile(new Uint8Array(readFileSync(`${DRAG_IN}/Donor system export.xlsx`)), "Donor system export.xlsx")]);
    expect(old.donors).toEqual(current.donors);
    expect(old.gifts).toEqual(current.gifts);
    expect(old.contacts).toEqual(current.contacts);
    expect(checkFiles(old).summary).toBe(checkFiles(current).summary);
    expect(checkFiles(old).ok).toBe(true);
    expect(old.files.map((f) => f.fileName)).toEqual([`${OLD} (Constituents)`, `${OLD} (Gifts)`, `${OLD} (Actions)`]);
  });

  test("is sent to the back end exactly as the payload its tests use", async () => {
    const sent = await filesForEngine([asFile(new Uint8Array(readFileSync(`${DRAG_IN}/${OLD}`)), OLD)]);
    const payload = await Promise.all(sent.map(async (f) => ({ name: f.name, text: await f.text() })));
    // To remake it after changing the conversion: UPDATE_FIXTURES=1 npx vitest run src/lib/data/old-excel.test.ts
    if (process.env.UPDATE_FIXTURES) writeFileSync(PAYLOAD, JSON.stringify(payload, null, 1) + "\n");
    expect(payload).toEqual(JSON.parse(readFileSync(PAYLOAD, "utf8")));
  });
});
