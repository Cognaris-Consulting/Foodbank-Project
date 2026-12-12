// CSV reading and writing. Pure: no files, no browser, no clock.

export interface CsvTable {
  header: string[];
  rows: string[][];
}

/**
 * Reads CSV text. Handles a byte-order mark, CRLF or LF, quoted cells, doubled
 * quotes, commas and line breaks inside quotes, and a missing final line break.
 */
export function parseCsv(text: string): CsvTable {
  const all: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;

  for (; i < n; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      all.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    all.push(row);
  }

  const nonEmpty = all.filter((r) => r.some((c) => c.trim() !== ""));
  const header = (nonEmpty.shift() ?? []).map((h) => h.trim());
  return { header, rows: nonEmpty };
}

/** Reads one row by column name. Missing columns read as "". */
export function cellReader(header: string[]) {
  const index = new Map<string, number>();
  header.forEach((h, i) => index.set(h.toLowerCase(), i));
  return {
    has: (name: string) => index.has(name.toLowerCase()),
    get: (row: string[], name: string) => {
      const i = index.get(name.toLowerCase());
      return i === undefined ? "" : (row[i] ?? "").trim();
    },
  };
}

type Cell = string | number | boolean | null | undefined;

/**
 * A cell that starts with = + - @ (or a tab or line break) can run as a formula
 * when the file is opened in Excel. A leading apostrophe makes Excel show it as text.
 * Plain numbers are left alone, so -25 stays a number.
 */
function guardFormula(text: string): string {
  if (text === "") return text;
  if (/^[=+\-@\t\r\n]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) return "'" + text;
  return text;
}

/** Writes CSV text that Excel opens directly: every cell quoted, CRLF line ends. */
export function toCsv(header: string[], rows: Cell[][]): string {
  const line = (cells: Cell[]) =>
    cells
      .map((c) => {
        const text = c === null || c === undefined ? "" : typeof c === "boolean" ? (c ? "yes" : "no") : String(c);
        return '"' + guardFormula(text).replace(/"/g, '""') + '"';
      })
      .join(",");
  return [line(header), ...rows.map(line)].join("\r\n") + "\r\n";
}
