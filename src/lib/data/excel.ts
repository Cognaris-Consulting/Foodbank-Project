// Excel in and out (.xlsx, .xlsm, .xls). Loaded only when an Excel file is dropped or exported,
// so the package is not part of the first page load.
//
// Only cell values are read. Macros in an .xlsm file are never loaded or run.
// We write .xlsx, never .xlsm: our files hold no macros, and mail filters often block .xlsm.

import * as XLSX from "xlsx";
import { parseCsv } from "./csv";
import type { TextFile } from "./read";

/**
 * Each sheet of a workbook that has anything in it, as CSV text: cell values only, dates as YYYY-MM-DD.
 * sheetCount counts every sheet, empty ones included.
 */
export function workbookSheets(bytes: ArrayBuffer | Uint8Array): { sheetCount: number; sheets: { sheet: string; text: string }[] } {
  const workbook = XLSX.read(bytes, { type: "array", cellDates: true, bookVBA: false });
  const sheets: { sheet: string; text: string }[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet["!ref"]) continue; // empty sheet
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
    const text = rows
      .map((row) =>
        row
          .map((cell) => {
            // A date cell becomes YYYY-MM-DD. Excel stores dates with no time zone, so read it as UTC.
            const value = cell instanceof Date ? new Date(cell.getTime() + 12 * 3600 * 1000).toISOString().slice(0, 10) : String(cell ?? "");
            return '"' + value.replace(/"/g, '""') + '"';
          })
          .join(","),
      )
      .join("\n");
    sheets.push({ sheet: sheetName, text });
  }
  return { sheetCount: workbook.SheetNames.length, sheets };
}

/** Turns each sheet of a workbook into CSV text, so the same reader handles CSV and Excel. */
export function workbookToTextFiles(bytes: ArrayBuffer | Uint8Array, fileName: string): TextFile[] {
  const { sheetCount, sheets } = workbookSheets(bytes);
  return sheets.map(({ sheet, text }) => ({ name: sheetCount > 1 ? `${fileName} (${sheet})` : fileName, text }));
}

/**
 * Turns one of our CSV exports into an .xlsx workbook.
 * Every cell is written as plain text or a number, never as a formula, so nothing in it can run.
 */
export function csvToWorkbookBytes(csv: string, sheetName: string): Uint8Array {
  const table = parseCsv(csv);
  const keepAsText = table.header.map((h) => /id|code|date|rank_note/i.test(h));
  const rows = table.rows.map((row) =>
    row.map((cell, i) => {
      // The CSV guards formula-looking cells with a leading apostrophe. Excel text cells need no guard.
      const text = /^'[=+\-@\t\r\n]/.test(cell) ? cell.slice(1) : cell;
      if (!keepAsText[i] && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(text)) return Number(text);
      return text;
    }),
  );
  const sheet = XLSX.utils.aoa_to_sheet([table.header, ...rows]);
  sheet["!cols"] = table.header.map((h, i) => ({ wch: Math.min(60, Math.max(h.length, ...rows.slice(0, 50).map((r) => String(r[i] ?? "").length)) + 2) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName.slice(0, 31));
  return new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
