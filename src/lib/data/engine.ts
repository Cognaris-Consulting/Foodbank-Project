// The bridge to the Python engine, which runs on this same computer (backend/README.md).
// The engine adds prediction models on top of the lists. If it is not running, these
// return null and the screen uses the browser's own logic (src/lib/logic) instead,
// so the tool always works.
//
//   const result = (await engineAnalyze(files, settings)) ?? null;
//   const lists = result ? result.lists : buildCallLists(await readDroppedFiles(files), settings);

import type { Activity, DonorData, EngineResult, Settings } from "@/types";

/**
 * This computer only. Never a remote address: files with names in them are sent here.
 *
 * Run from source, the page is served by Next.js and the back end listens at its own address.
 * In the installed app (built with `npm run build:app`) the back end serves the page itself, so the
 * address is empty and every call is a plain path on the same address as the page ("/state").
 */
export const ENGINE_URL = process.env.NEXT_PUBLIC_ENGINE_SAME_ORIGIN === "1" ? "" : "http://127.0.0.1:8000";

/** true in the installed app, where the back end serves the page: the page cannot be open without it. */
export const ENGINE_SERVES_PAGE = ENGINE_URL === "";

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

async function json<T>(path: string, init?: RequestInit, timeoutMs = 10_000): Promise<T | null> {
  try {
    const response = await fetch(ENGINE_URL + path, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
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
  /** The settings saved on this computer. null until something has been saved; missing from an older back end. */
  settings?: Partial<Settings> | null;
  /** { donor ID: staff name, or null for nobody } as saved on this computer. Missing from an older back end. */
  assignments?: Record<string, string | null>;
}

/**
 * Asks the back end what it is holding. null if it is not running.
 * Just after a restart the back end is rebuilding its models from the files loaded last, and this call
 * waits for that, so it is given two minutes. When the back end is off the answer is immediate.
 */
export async function engineState(): Promise<EngineState | null> {
  return json<EngineState>("/state", undefined, 120_000);
}

/**
 * Saves the settings on this computer, so they come back in any browser and after a restart.
 * keepalive lets a save that was just sent finish while the page is closing.
 */
export async function engineSaveSettings(settings: Settings): Promise<boolean> {
  const saved = await json<{ settings: unknown }>("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings), keepalive: true });
  return saved !== null;
}

/** Saves who each donor is assigned to, on this computer. Send the whole map: it replaces what was saved. */
export async function engineSaveAssignments(assignments: Record<string, string | null>): Promise<boolean> {
  const saved = await json<{ assignments: unknown }>("/assignments", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(assignments) });
  return saved !== null;
}

// ------------------------------------------------------------ which saved copy to use

/** null when there is nothing in it: nothing at all, an empty list, or an object holding only empty lists and objects. */
export function savedOrNull<T>(value: T | null | undefined): T | null {
  const nothingIn = (v: unknown): boolean => v === null || v === undefined || (Array.isArray(v) ? v.length === 0 : typeof v === "object" && Object.keys(v).length === 0);
  if (nothingIn(value)) return null;
  if (typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every((v) => v !== null && typeof v === "object" && nothingIn(v))) return null;
  return value as T;
}

export interface SavedChoice<T> {
  /** The copy to show, or null when neither place has one. */
  value: T | null;
  from: "browser" | "disk" | "none";
  /** true when the browser's copy should be sent to the back end, because the disk has none yet. */
  seedDisk: boolean;
}

/**
 * The settings, the log, the labels and the assignments are each kept twice: in this browser's storage and
 * in a file the back end keeps on this computer. This picks one when the page opens.
 *
 *   the disk has none      the browser's copy, which is then sent to the disk once (the first run after an upgrade)
 *   the browser has none   the disk's copy (another browser, or a cleared history)
 *   both have one          the disk's when `diskWins` (the installed app, where every change reached the disk);
 *                          otherwise the browser's, as before
 */
export function chooseSaved<T>(browser: T | null | undefined, disk: T | null | undefined, diskWins: boolean): SavedChoice<T> {
  const fromBrowser = savedOrNull(browser);
  const fromDisk = savedOrNull(disk);
  if (fromDisk === null) return fromBrowser === null ? { value: null, from: "none", seedDisk: false } : { value: fromBrowser, from: "browser", seedDisk: true };
  if (fromBrowser === null || diskWins) return { value: fromDisk, from: "disk", seedDisk: false };
  return { value: fromBrowser, from: "browser", seedDisk: false };
}

/** Saves the labels on the laptop. Returns the cleaned copy, or null if it was not saved. */
export async function engineSaveLabels(labels: DonorLabels): Promise<DonorLabels | null> {
  return json<DonorLabels>("/labels", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(labels) });
}

/** For a "Clear saved activity" button. Export the activities first. */
export async function engineClearActivities(): Promise<number | null> {
  return (await json<{ cleared: number }>("/activities", { method: "DELETE" }))?.cleared ?? null;
}
