// The bridge to the Python engine, which runs on this same computer (backend/README.md).
// The engine adds prediction models on top of the lists. If it is not running, these
// return null and the screen uses the browser's own logic (src/lib/logic) instead,
// so the tool always works.
//
//   const result = (await engineAnalyze(files, settings)) ?? null;
//   const lists = result ? result.lists : buildCallLists(await readDroppedFiles(files), settings);

import type { EngineResult, Settings } from "@/types";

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

/** The same answer for the built-in sample files. Returns null if the engine is not running. */
export async function engineSample(): Promise<EngineResult | null> {
  return call("/sample");
}
