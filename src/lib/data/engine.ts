// The bridge to the Python engine, which runs on this same computer (backend/README.md).
// The engine adds prediction models on top of the lists. If it is not running, these
// return null and the screen uses the browser's own logic (src/lib/logic) instead,
// so the tool always works.
//
//   const result = (await engineAnalyze(files, settings)) ?? null;
//   const lists = result ? result.lists : buildCallLists(await readDroppedFiles(files), settings);

import type { Activity, EngineResult, Settings } from "@/types";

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

/** Sends the dropped files to the local engine. Returns null if the engine is not running. */
export async function engineAnalyze(files: File[], settings?: Partial<Settings>): Promise<EngineResult | null> {
  const body = new FormData();
  for (const file of files) body.append("files", file, file.name);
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

/** For a "Clear saved activity" button. Export the activities first. */
export async function engineClearActivities(): Promise<number | null> {
  return (await json<{ cleared: number }>("/activities", { method: "DELETE" }))?.cleared ?? null;
}

// ------------------------------------------------------------ re-sync on each new export

/** Cancels one move, e.g. a move to Donated that re-sync made. Returns the undo record, or null. */
export async function engineUndoActivity(id: string): Promise<Activity | null> {
  return json<Activity>(`/activities/${encodeURIComponent(id)}/undo`, { method: "POST" });
}

/** Closes one item in changes.needsReview once a person has looked at it. */
export async function engineDismissReview(key: string): Promise<boolean> {
  const done = await json<{ dismissed: string }>("/review/dismiss", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
  });
  return done !== null;
}

/** The demo's "next week's export": the sample plus new gifts for the donors moved on the board. */
export async function engineSampleNextWeek(): Promise<EngineResult | null> {
  return call("/sample/next-week");
}

/** Forgets the previous export, so the next load is a fresh baseline. The activity log is kept. */
export async function engineResetSync(): Promise<boolean> {
  return (await json<{ reset: boolean }>("/reset-sync", { method: "POST" }))?.reset ?? false;
}
