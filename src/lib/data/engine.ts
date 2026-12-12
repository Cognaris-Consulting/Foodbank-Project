// The bridge to the Python engine, which runs on this same computer (backend/README.md).
// The engine adds prediction models on top of the lists. If it is not running, these
// return null and the screen uses the browser's own logic (src/lib/logic) instead,
// so the tool always works.
//
//   const result = (await engineAnalyze(files, settings)) ?? null;
//   const lists = result ? result.lists : buildCallLists(await readDroppedFiles(files), settings);

import type { Activity, DonorData, EngineResult, Settings } from "@/types";

/** This computer only. Never a remote address: files with names in them are sent here. */
export const ENGINE_URL = "http://127.0.0.1:8000";

async function call(path: string, init?: RequestInit, timeoutMs = 60_000): Promise<EngineResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(ENGINE_URL + path, { ...init, signal: controller.signal, cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as EngineResult;
  } catch {
    return null; // not running, or it did not answer in time
  } finally {
    clearTimeout(timer);
  }
}

/** true when the Python engine is running on this computer. */
export async function engineIsRunning(): Promise<boolean> {
  try {
    const response = await fetch(ENGINE_URL + "/health", { cache: "no-store", signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

/** What the back end opens itself: CSV, and the newer Excel formats (it reads them with openpyxl). */
const ENGINE_OPENS = /\.(csv|xlsx|xlsm)$/i;
/** Workbooks the browser can open (src/lib/data/excel.ts). */
const BROWSER_WORKBOOK = /\.(xlsx|xlsm|xls)$/i;

/**
 * The files as the back end should receive them. A workbook the back end cannot open, such as the old
 * .xls format Raiser's Edge exports, is read here with the browser's own reader and sent as one CSV per
 * sheet instead. Only cell values go across: no macros, no formulas, no hidden properties of the file.
 * Each CSV is named "<original file name> (<sheet name>)", the name the browser's own reader gives a sheet,
 * so the back end's messages still name the file the person dropped. The back end then
 * recognises, filters and checks the sheets exactly as it does any other file.
 *
 * A file that cannot be opened as a workbook is left out: the browser's reader has already said so.
 */
export async function filesForEngine(files: File[]): Promise<File[]> {
  const out: File[] = [];
  for (const file of files) {
    if (ENGINE_OPENS.test(file.name) || !BROWSER_WORKBOOK.test(file.name)) {
      out.push(file);
      continue;
    }
    try {
      const { workbookSheets } = await import("./excel");
      for (const { sheet, text } of workbookSheets(await file.arrayBuffer()).sheets) {
        out.push(new File([text], `${file.name} (${sheet})`, { type: "text/csv" }));
      }
    } catch {
      // not a workbook after all
    }
  }
  return out;
}

/** Sends the dropped files to the local engine. Returns null if the engine is not running. */
export async function engineAnalyze(files: File[], settings?: Partial<Settings>): Promise<EngineResult | null> {
  const body = new FormData();
  for (const file of await filesForEngine(files)) body.append("files", file, file.name);
  if (settings) body.append("settings", JSON.stringify(settings));
  return call("/analyze", { method: "POST", body });
}

/**
 * Re-ranks the files loaded last with new settings. Use this when a slider moves: it answers in well
 * under a second, because the prediction models are kept and not retrained. Returns null if the back
 * end is not running or nothing has been loaded yet.
 */
export async function engineRerank(settings: Partial<Settings>): Promise<EngineResult | null> {
  return call("/rank", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) }, 30_000);
}

/** The same answer for the built-in sample files. Returns null if the engine is not running. */
export async function engineSample(): Promise<EngineResult | null> {
  return call("/sample");
}

// ------------------------------------------------------------ exports and the activity log

export type ExportKind = "this-week" | "activities" | "for-claude";

/**
 * A link that downloads one of the three export files from the back end, for the files loaded last.
 * Use it as the href of a plain <a download>. "for-claude" is always CSV and never has names.
 *
 * The file for Claude comes in two forms:
 *   "full" (default)   the donor ID and the real values, as the food bank's rule allows
 *   "deidentified"     a random code in place of the ID, and bands in place of exact values and dates
 */
export function engineExportUrl(kind: ExportKind, format: "csv" | "xlsx" = "csv", detail: "full" | "deidentified" = "full"): string {
  if (kind === "for-claude") return `${ENGINE_URL}/export/for-claude?detail=${detail}`;
  return `${ENGINE_URL}/export/${kind}?format=${format}`;
}

/** An activity as the back end returns it. givenSinceContact fills the Donated column. */
export type LoggedActivity = Activity & { givenSinceContact?: number };

async function json<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const response = await fetch(ENGINE_URL + path, { ...init, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Every logged activity, oldest first. null if the back end is not running. */
export async function engineActivities(): Promise<LoggedActivity[] | null> {
  return (await json<{ activities: LoggedActivity[] }>("/activities"))?.activities ?? null;
}

/** Saves one activity on the laptop. Returns it with its id, or null if it was not saved. */
export async function engineLogActivity(activity: Omit<Activity, "id">): Promise<Activity | null> {
  return json<Activity>("/activities", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(activity) });
}

/** Sends the screen's whole log, so the back end's copy (and its export) always matches what is on screen. */
export async function engineSaveActivities(activities: Activity[]): Promise<boolean> {
  const saved = await json<{ saved: number }>("/activities", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(activities) });
  return saved !== null;
}

/** Labels staff put on donors: the full list of labels, and which donors carry which. */
export interface DonorLabels {
  all: string[];
  byDonor: Record<string, string[]>;
}

/** What the back end is holding, for a page that has just been refreshed. */
export interface EngineState {
  loaded: boolean;
  source: "sample" | "files" | null;
  data: DonorData | null;
  result: EngineResult | null;
  activities: Activity[];
  labels: DonorLabels;
}

/** Asks the back end what it is holding. null if it is not running. */
export async function engineState(): Promise<EngineState | null> {
  return json<EngineState>("/state");
}

/** Saves the labels on the laptop. Returns the cleaned copy, or null if it was not saved. */
export async function engineSaveLabels(labels: DonorLabels): Promise<DonorLabels | null> {
  return json<DonorLabels>("/labels", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(labels) });
}

/** For a "Clear saved activity" button. Export the activities first. */
export async function engineClearActivities(): Promise<number | null> {
  return (await json<{ cleared: number }>("/activities", { method: "DELETE" }))?.cleared ?? null;
}
