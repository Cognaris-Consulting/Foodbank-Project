// Did every file we need arrive, and is anything in them missing? Pure: read data in, a checklist out.
// The board refuses to load when a needed file is missing, so nobody works from half the picture.

import type { DonorData, FileKind } from "@/types";

export interface FileCheckItem {
  kind: Exclude<FileKind, "appeals">;
  /** "Donors", "Gifts", "Contact log", "Capacity file". */
  label: string;
  /** required: the board will not load without it. recommended: it loads, with a clear warning. */
  needed: "required" | "recommended" | "optional";
  found: boolean;
  /** Rows that were read and used. */
  rows: number;
  /** Rows left out because a needed value was missing or unreadable. */
  skipped: number;
  fileName: string | null;
  /** What it means when this file is missing or has gaps, in plain words. "" when all is well. */
  note: string;
}

export interface FileCheck {
  /** false when a required file is missing or empty: do not load. */
  ok: boolean;
  items: FileCheckItem[];
  /** Labels of the required files that are missing, e.g. ["Gifts"]. */
  missingRequired: string[];
  /** One line for a message: "Donors 906 · Gifts 3,021 · Contact log 675 · Capacity file not loaded (optional)". */
  summary: string;
  /** Plain sentences about gaps that do not stop the load. */
  cautions: string[];
  /** The workbook's name when everything came from the sheets of one workbook, as a Raiser's Edge .xls export does. */
  workbook: string | null;
}

/** missing(book): what to say when it is absent. book is the workbook's name when everything came from one workbook. */
const SPEC: { kind: FileCheckItem["kind"]; label: string; needed: FileCheckItem["needed"]; missing: (book: string | null) => string }[] = [
  {
    kind: "donors",
    label: "Donors",
    needed: "required",
    missing: (book) => `${book ? `"${book}" has no donor sheet.` : "The donor file is missing."} Without it there is nobody to list.`,
  },
  {
    kind: "gifts",
    label: "Gifts",
    needed: "required",
    missing: (book) => `${book ? `"${book}" has no gift sheet.` : "The gift file is missing."} Without gifts nobody can be ranked.`,
  },
  {
    kind: "contacts",
    label: "Contact log",
    needed: "recommended",
    missing: (book) =>
      `${book ? `"${book}" has no contact log sheet` : "The contact log is missing"}, so donors you reached recently cannot be left off the list. Add it if you have it.`,
  },
  { kind: "capacity", label: "Capacity file", needed: "optional", missing: () => "" },
];

/** "Export.xls (Gifts)" is the Gifts sheet of Export.xls: the name both readers give a sheet of a workbook. */
export function sheetOf(fileName: string): { book: string; sheet: string } | null {
  const m = /^(.+\.(?:xlsx|xlsm|xls)) \((.+)\)$/i.exec(fileName);
  return m ? { book: m[1], sheet: m[2] } : null;
}

/** More than this share of rows unreadable means the file is probably the wrong export or a damaged one. */
const TOO_MANY_SKIPPED = 0.05;

export function checkFiles(data: DonorData): FileCheck {
  const used: Record<FileCheckItem["kind"], number> = {
    donors: data.donors.length,
    gifts: data.gifts.length,
    contacts: data.contacts.length,
    capacity: data.capacity.length,
  };
  const cautions: string[] = [];
  const books = new Set(data.files.map((f) => sheetOf(f.fileName)?.book ?? null));
  const workbook = books.size === 1 ? ([...books][0] ?? null) : null;
  const items: FileCheckItem[] = SPEC.map((spec) => {
    const reports = data.files.filter((f) => f.kind === spec.kind);
    const skipped = reports.reduce((total, f) => total + f.skipped, 0);
    const total = reports.reduce((sum, f) => sum + f.rows, 0);
    const found = used[spec.kind] > 0;
    let note = found ? "" : spec.missing(workbook);
    if (found && total > 0 && skipped / total > TOO_MANY_SKIPPED) {
      const sheet = reports.length === 1 ? sheetOf(reports[0].fileName) : null;
      const where = sheet ? `the ${sheet.sheet} sheet of "${sheet.book}"` : `the ${spec.label.toLowerCase()} file`;
      note = `${skipped.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} rows in ${where} could not be read. Check it is the right export.`;
    }
    if (note && (found || spec.needed === "recommended")) cautions.push(note);
    return { kind: spec.kind, label: spec.label, needed: spec.needed, found, rows: used[spec.kind], skipped, fileName: reports[0]?.fileName ?? null, note };
  });

  // Gaps inside the files that would quietly change the list.
  if (used.donors > 0 && used.gifts > 0) {
    const withGifts = new Set(data.gifts.map((g) => g.constituent_id));
    const share = data.donors.filter((d) => withGifts.has(d.constituent_id)).length / used.donors;
    if (share < 0.5) cautions.push(`Only ${Math.round(share * 100)}% of the donors have any gift in the gift file. The two files may be from different exports.`);
    if (data.latestGiftDate && used.contacts > 0) {
      const lastContact = data.contacts.reduce((last, c) => (c.date > last ? c.date : last), "");
      if (lastContact && Math.abs(Date.UTC(+lastContact.slice(0, 4), +lastContact.slice(5, 7) - 1, +lastContact.slice(8, 10)) - Date.UTC(+data.latestGiftDate.slice(0, 4), +data.latestGiftDate.slice(5, 7) - 1, +data.latestGiftDate.slice(8, 10))) > 120 * 86_400_000) {
        cautions.push(`The newest gift is from ${data.latestGiftDate} and the newest contact from ${lastContact}. The files may be from different exports.`);
      }
    }
  }

  const missingRequired = items.filter((i) => i.needed === "required" && !i.found).map((i) => i.label);
  const summary = items
    .map((i) => (i.found ? `${i.label} ${i.rows.toLocaleString("en-US")}` : `${i.label} ${i.needed === "optional" ? "not loaded (optional)" : "MISSING"}`))
    .join(" · ");
  return { ok: missingRequired.length === 0, items, missingRequired, summary, cautions, workbook };
}

/** The message when a required file is missing, so the board did not load. */
export function notLoadedMessage(check: FileCheck): string {
  const many = check.missingRequired.length > 1;
  if (check.workbook) {
    const sheets = check.missingRequired.map((label) => label.toLowerCase()).join(" or ");
    const exports = check.missingRequired.map((label) => label.toLowerCase().replace(/s$/, "")).join(" and ");
    return `Not loaded yet: "${check.workbook}" has no ${sheets} sheet. Drop the ${exports} export${many ? "s" : ""} as well and the board will load.`;
  }
  const what = check.missingRequired.map((label) => `the ${label.toLowerCase()} file`).join(" and ");
  return `Not loaded yet: ${what} ${many ? "are" : "is"} missing. Drop ${many ? "them" : "it"} and the board will load.`;
}
