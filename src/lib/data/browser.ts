// The two ways files get in, both inside the browser. Nothing is uploaded anywhere.

import type { DonorData, ExportFile } from "@/types";
import { readFiles, type TextFile } from "./read";

/** The sample files in public/sample: the event's four invented files, plus an invented capacity file. */
export const SAMPLE_FILES = [
  "p2_constituents.csv",
  "p2_gifts.csv",
  "p2_contact_log.csv",
  "p2_appeals.csv",
  "capacity_invented.csv",
];

/** For the "load sample" button. */
export async function loadSample(): Promise<DonorData> {
  const files: TextFile[] = await Promise.all(
    SAMPLE_FILES.map(async (name) => {
      const response = await fetch(`/sample/${name}`);
      if (!response.ok) throw new Error(`Could not load the sample file ${name}.`);
      return { name, text: await response.text() };
    }),
  );
  return readFiles(files);
}

/**
 * What the file picker offers: CSV, and Excel in the current format (.xlsx, .xlsm) and the old one (.xls),
 * which is what Raiser's Edge exports. By extension and by type, since some computers label files only one way.
 */
export const ACCEPTED_FILE_TYPES = [
  ".csv",
  ".xlsx",
  ".xlsm",
  ".xls",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.macroEnabled.12",
  "application/vnd.ms-excel",
].join(",");
/** A larger file is not read: it would freeze the page. A year of gifts is a few megabytes. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/**
 * For the drop area. Pass the File objects from the drop or the file picker. CSV and Excel (.xlsx, .xlsm and
 * the old .xls) all work, and one workbook can hold every export as its own sheet. This is also what runs
 * when the back end is off, so an .xls is read here directly.
 */
export async function readDroppedFiles(files: File[]): Promise<DonorData> {
  const texts: TextFile[] = [];
  const notRead: string[] = [];
  const tooBig: string[] = [];
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) {
      tooBig.push(file.name);
      continue;
    }
    if (/\.(xlsx|xlsm|xls)$/i.test(file.name)) {
      try {
        const { workbookToTextFiles } = await import("./excel");
        texts.push(...workbookToTextFiles(await file.arrayBuffer(), file.name));
      } catch {
        notRead.push(file.name);
      }
    } else {
      texts.push({ name: file.name, text: await file.text() });
    }
  }
  const data = readFiles(texts);
  for (const name of tooBig) data.warnings.unshift(`"${name}" is larger than 20 MB, so it was not read.`);
  for (const name of notRead) {
    data.warnings.unshift(`"${name}" could not be opened as an Excel workbook. In Excel, use File, Save As, CSV, then drop the CSV.`);
  }
  return data;
}

/**
 * Saves one of the staff exports as an Excel workbook (.xlsx) in place of CSV.
 * The file for Claude stays CSV: plain text is what AI tools read best.
 */
export async function downloadAsExcel(file: ExportFile): Promise<void> {
  const { csvToWorkbookBytes } = await import("./excel");
  const bytes = csvToWorkbookBytes(file.content, "List");
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  saveBlob(file.fileName.replace(/\.csv$/i, ".xlsx"), blob);
}

function saveBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Starts a download of text the tool built. Used by the Export menu. */
export function downloadText(fileName: string, mimeType: string, content: string): void {
  saveBlob(fileName, new Blob([content], { type: mimeType }));
}
