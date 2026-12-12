// What the screen calls to get files in and out. Nothing is uploaded anywhere.
//
//   import { loadSample, readDroppedFiles, thisWeekFile, activitiesFile, fileForClaude, downloadText, downloadAsExcel } from "@/lib/data";

export { readFiles, detectKind, KEPT_COLUMNS, type TextFile } from "./read";
export { parseCsv, toCsv } from "./csv";
export { loadSample, readDroppedFiles, downloadText, downloadAsExcel, SAMPLE_FILES } from "./browser";
export { thisWeekFile, activitiesFile, fileForClaude, claudeCodes, amountBand, CLAUDE_COLUMNS } from "./exports";
