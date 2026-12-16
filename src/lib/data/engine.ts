// The bridge to the Python engine, which runs on this same computer (backend/README.md).
// The engine is the one source of truth: it reads the export, ranks the donors and sends back both the lists
// and the data it read (EngineResult.data), so the screen never reads the files itself when it answers.
//
// In the installed app there is nothing else: if the engine does not answer, the screen says so.
// Run from source with the engine off, the screen falls back to the older browser formula (src/lib/logic),
// under a banner that says the results differ from the app.
//
//   const answer = await engineLoad(files, settings);
//   if (answer.kind === "ok") show(answer.result.data, answer.result.lists);

import type { Activity, DonorData, EngineResult, RankedDonor, Settings } from "@/types";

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

/**
 * How a load went:
 *   "ok"        the engine read the files; check result.fileCheck.ok and result.needsColumns
 *   "refused"   the engine answered with an error; `message` says why in plain words
 *   "off"       the engine did not answer (not running, or it took too long)
 */
export type EngineLoad = { kind: "ok"; result: EngineResult } | { kind: "refused"; message: string } | { kind: "off" };

/** The engine's own plain-words reason, from an error answer, or a general one. */
async function reasonOf(response: Response, otherwise: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    return typeof body.detail === "string" && body.detail ? body.detail : otherwise;
  } catch {
    return otherwise;
  }
}

/** Sends the dropped files to the local engine, and says how it went. Old .xls workbooks are sent as CSV. */
export async function engineLoad(files: File[], settings?: Partial<Settings>, timeoutMs = 180_000): Promise<EngineLoad> {
  const body = new FormData();
  for (const file of await filesForEngine(files)) body.append("files", file, file.name);
  if (settings) body.append("settings", JSON.stringify(settings));
  try {
    const response = await fetch(ENGINE_URL + "/analyze", { method: "POST", body, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { kind: "refused", message: await reasonOf(response, "The engine could not work with these files.") };
    return { kind: "ok", result: (await response.json()) as EngineResult };
  } catch {
    return { kind: "off" };
  }
}

/**
 * Saves the answer to "which column is which?" for one export, so the same export is read without asking next
 * time. `signature` comes from the question (ColumnQuestion.signature); `mapping` is { field: heading }.
 * Calls PUT /column-map with { signature, mapping }.
 */
export async function engineSaveColumnMap(signature: string, mapping: Record<string, string>): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetch(ENGINE_URL + "/column-map", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signature, mapping }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return { ok: true };
    if (response.status === 404 || response.status === 405) return { ok: false, message: "This copy of the tool cannot save column choices yet. Ask whoever set it up to update it." };
    return { ok: false, message: await reasonOf(response, "The column choices could not be saved.") };
  } catch {
    return { ok: false, message: "The tool's engine is not answering, so the column choices were not saved." };
  }
}

/**
 * "Choose the columns again": forgets every saved answer to "which column is which?" (DELETE /column-map), so the
 * next load of an export asks again when the tool cannot tell.
 */
export async function engineForgetColumnMaps(): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetch(ENGINE_URL + "/column-map", { method: "DELETE", cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (response.ok) return { ok: true };
    if (response.status === 404 || response.status === 405) return { ok: false, message: "This copy of the tool cannot forget column choices yet. Ask whoever set it up to update it." };
    return { ok: false, message: await reasonOf(response, "The column choices could not be cleared.") };
  } catch {
    return { ok: false, message: "The tool's engine is not answering, so the column choices were not cleared." };
  }
}

/** Sends the dropped files to the local engine. Returns null if the engine is not running or refused them. */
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

/**
 * Everything worked out for one donor in the latest ranking (facts, factors, scoring items, the chance sentences),
 * for an opened card: GET /donor/{id}. The lists carry short rows without these. Returns null when the engine is
 * not running or the donor is on no list.
 */
export async function engineDonor(constituentId: string): Promise<RankedDonor | null> {
  const answer = await json<{ row?: RankedDonor | null }>(`/donor/${encodeURIComponent(constituentId)}`, undefined, 15_000);
  return answer?.row ?? null;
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

/**
 * How a save went:
 *   "saved"    the back end has it on this computer's disk
 *   "refused"  the back end answered but did not save it
 *   "off"      the back end did not answer (not running, or closing)
 */
export type SaveOutcome = "saved" | "refused" | "off";

async function save(path: string, body: unknown, keepalive = false): Promise<SaveOutcome> {
  try {
    const response = await fetch(ENGINE_URL + path, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      keepalive,
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? "saved" : "refused";
  } catch {
    return "off";
  }
}

/**
 * true when a save that went this way means the change is not kept anywhere that lasts. In the installed app
 * the disk is the only lasting copy, so any failure counts. Run from source, the browser keeps its own copy
 * when the back end is off, so only a save the back end refused counts.
 */
export function saveFailed(outcome: SaveOutcome, diskIsTheOnlyCopy: boolean): boolean {
  return outcome === "refused" || (outcome === "off" && diskIsTheOnlyCopy);
}

/** Sends the screen's whole log, so the back end's copy (and its export) always matches what is on screen. */
export async function engineSaveActivities(activities: Activity[]): Promise<SaveOutcome> {
  return save("/activities", activities);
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
  /** The files as read. result.data holds the same, with the unrecognised-words report. */
  data: DonorData | null;
  result: EngineResult | null;
  activities: Activity[];
  labels: DonorLabels;
  /** The settings saved on this computer. null until something has been saved; missing from an older back end. */
  settings?: Partial<Settings> | null;
  /** { donor ID: staff name, or null for nobody } as saved on this computer. Missing from an older back end. */
  assignments?: Record<string, string | null>;
  /** Whether each has ever been saved on this computer ("saved, and empty now" is not "never saved"). Missing from an older back end. */
  saved?: Partial<Record<"activities" | "labels" | "settings" | "assignments", boolean>>;
  /** true while the back end is still reading back the files loaded last after a start: ask again shortly. */
  restoring?: boolean;
}

/**
 * What the page does with the back end's answer when it opens:
 *   "wait"     the files loaded last are still being read back: keep showing the loading board and ask again
 *   "files"    show the files loaded last
 *   "sample"   nothing was loaded (or the back end is off): open the sample
 */
export function whatToOpen(state: EngineState | null): "wait" | "files" | "sample" {
  if (state?.restoring) return "wait";
  return state?.loaded && state.source === "files" && state.data && state.result ? "files" : "sample";
}

/**
 * After a load finishes: true when the settings on screen are not the ones the load was ranked with (a slider
 * moved while the files were being scored), so the lists must be ranked again. Both are forEngine(...) as JSON.
 */
export function rerankAfterLoad(usedByLoad: string | null, onScreen: string): boolean {
  return usedByLoad !== null && usedByLoad !== onScreen;
}

/**
 * Asks the back end what it is holding. null if it is not running.
 * Just after a restart the back end is rebuilding its models from the files loaded last. It waits a little
 * for that, then answers `restoring: true`, and the page asks again (see whatToOpen).
 */
export async function engineState(): Promise<EngineState | null> {
  return json<EngineState>("/state", undefined, 60_000);
}

/**
 * Saves the settings on this computer, so they come back in any browser and after a restart.
 * keepalive lets a save that was just sent finish while the page is closing.
 */
export async function engineSaveSettings(settings: Settings): Promise<SaveOutcome> {
  return save("/settings", settings, true);
}

/** Saves who each donor is assigned to, on this computer. Send the whole map: it replaces what was saved. */
export async function engineSaveAssignments(assignments: Record<string, string | null>): Promise<SaveOutcome> {
  return save("/assignments", assignments);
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
  /** true when the browser's copy should be sent to the back end: the disk has never had one, or (run from source) it differs. */
  seedDisk: boolean;
}

/** The same saved copy, whatever order the keys of its objects are in. */
export function sameSaved(a: unknown, b: unknown): boolean {
  const stable = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(stable) : v !== null && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
}

/**
 * The settings, the log, the labels and the assignments are each kept twice: in this browser's storage and
 * in a file the back end keeps on this computer. This picks one when the page opens.
 *
 *   the disk never had one    the browser's copy, which is then sent to the disk once (the first run after an upgrade)
 *   the disk's is empty but   the disk's (empty) copy: it was emptied on purpose, perhaps in another browser, and
 *     was saved               an older copy in this browser must not bring the entries back
 *   the browser has none      the disk's copy (another browser, or a cleared history)
 *   both have one             the disk's when `diskWins` (the installed app, where every change reached the disk);
 *                             otherwise the browser's, which is sent to the disk when it differs (changes made
 *                             while the back end was off), so the exports match the screen
 *
 * diskEverSaved comes from the back end's `saved` answer. undefined (an older back end) treats an empty disk
 * copy as never saved, as before.
 */
export function chooseSaved<T>(browser: T | null | undefined, disk: T | null | undefined, diskWins: boolean, diskEverSaved?: boolean): SavedChoice<T> {
  const fromBrowser = savedOrNull(browser);
  const fromDisk = savedOrNull(disk);
  if (fromDisk === null) {
    if (diskEverSaved && disk !== null && disk !== undefined) return { value: disk, from: "disk", seedDisk: false };
    return fromBrowser === null ? { value: null, from: "none", seedDisk: false } : { value: fromBrowser, from: "browser", seedDisk: true };
  }
  if (fromBrowser === null || diskWins) return { value: fromDisk, from: "disk", seedDisk: false };
  return { value: fromBrowser, from: "browser", seedDisk: !sameSaved(fromBrowser, fromDisk) };
}

/** Saves the labels on the laptop. Send them all: they replace what was saved. */
export async function engineSaveLabels(labels: DonorLabels): Promise<SaveOutcome> {
  return save("/labels", labels);
}

/** For a "Clear saved activity" button. Export the activities first. */
export async function engineClearActivities(): Promise<number | null> {
  return (await json<{ cleared: number }>("/activities", { method: "DELETE" }))?.cleared ?? null;
}
