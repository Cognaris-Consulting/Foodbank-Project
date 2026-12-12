// The two ways files get in, both inside the browser. Nothing is uploaded anywhere.

import type { DonorData } from "@/types";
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

/** For the drop area. Pass the File objects from the drop or the file picker. */
export async function readDroppedFiles(files: File[]): Promise<DonorData> {
  const texts: TextFile[] = [];
  const notRead: string[] = [];
  for (const file of files) {
    if (/\.(xlsx|xlsm|xls)$/i.test(file.name)) {
      notRead.push(file.name);
      continue;
    }
    texts.push({ name: file.name, text: await file.text() });
  }
  const data = readFiles(texts);
  for (const name of notRead) {
    data.warnings.unshift(`"${name}" is an Excel workbook, which this version cannot read yet. In Excel, use File, Save As, CSV, then drop the CSV.`);
  }
  return data;
}

/** Starts a download of text the tool built. Used by the Export menu. */
export function downloadText(fileName: string, mimeType: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
