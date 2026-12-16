// What the screen calls to get files in and out. Nothing is uploaded anywhere.
//
//   import { loadSample, readDroppedFiles, thisWeekFile, activitiesFile, fileForClaude, downloadText, downloadAsExcel } from "@/lib/data";

export { readFiles, detectKind, KEPT_COLUMNS, type TextFile } from "./read";
export { parseCsv, toCsv } from "./csv";
export { loadSample, readDroppedFiles, downloadText, downloadAsExcel, SAMPLE_FILES, ACCEPTED_FILE_TYPES, MAX_FILE_BYTES } from "./browser";
export { thisWeekFile, activitiesFile, fileForClaude, claudeCodes, amountBand, CLAUDE_COLUMNS } from "./exports";
export {
  engineAnalyze,
  engineLoad,
  engineSaveColumnMap,
  engineForgetColumnMaps,
  filesForEngine,
  engineSample,
  engineDonor,
  engineRerank,
  engineIsRunning,
  engineExportUrl,
  engineActivities,
  engineLogActivity,
  engineSaveActivities,
  engineSaveLabels,
  engineState,
  engineSaveSettings,
  engineSaveAssignments,
  engineClearActivities,
  chooseSaved,
  savedOrNull,
  sameSaved,
  saveFailed,
  whatToOpen,
  rerankAfterLoad,
  ENGINE_URL,
  ENGINE_SERVES_PAGE,
  type SavedChoice,
  type EngineLoad,
  type SaveOutcome,
  type ExportKind,
  type LoggedActivity,
  type DonorLabels,
  type EngineState,
} from "./engine";
export { checkFiles, notLoadedMessage, type FileCheck, type FileCheckItem } from "./check";
