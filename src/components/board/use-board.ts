"use client";

// Everything the screen remembers: the files that were read, the sliders, the activity log
// and the filters. The data and the formula come from src/lib/data and src/lib/logic.
// Nothing here leaves the browser. The activity log and the settings are kept in this
// browser's own storage so a refresh does not lose a morning of calls; donor files are not.

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Activity, CallResult, Channel, DonorData, ListName, Settings } from "@/types";
import { loadSample, readDroppedFiles } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS } from "@/lib/logic";
import {
  buildColumns,
  buildModel,
  CORE_STEPS,
  NO_FILTERS,
  ownersOf,
  STEP_DONATED,
  stepAfterContact,
  waitingCounts,
  type BoardFilters,
} from "./pipeline";

const ACTIVITY_KEY = "donors-to-call.activities.v1";
const SETTINGS_KEY = "donors-to-call.settings.v1";

export type BoardStatus = "loading" | "ready" | "empty" | "error";
export type DataSource = "sample" | "files";

function readStored<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const text = window.localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

function store(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be full or switched off. The tool still works for this session.
  }
}

/** Saved settings laid over the defaults, so a setting added later still has a value. */
function mergeSettings(saved: Partial<Settings> | null): Settings {
  if (!saved) return DEFAULT_SETTINGS;
  const steps = Array.isArray(saved.steps) && CORE_STEPS.every((s) => saved.steps!.includes(s)) ? saved.steps : DEFAULT_SETTINGS.steps;
  return { ...DEFAULT_SETTINGS, ...saved, risk: { ...DEFAULT_SETTINGS.risk, ...(saved.risk ?? {}) }, steps };
}

let activityCounter = 0;
function newActivityId(): string {
  activityCounter += 1;
  return `a${Date.now().toString(36)}${activityCounter.toString(36)}`;
}

export interface LogInput {
  channel: Channel;
  result: CallResult | null;
  notes: string;
}

export function useBoard() {
  const [status, setStatus] = useState<BoardStatus>("loading");
  const [data, setData] = useState<DonorData | null>(null);
  const [source, setSource] = useState<DataSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  // The saved log and sliders come back from this browser's storage. The first thing on screen
  // is the loading board either way, so reading them here cannot make the page flicker.
  const [settings, setSettings] = useState<Settings>(() => mergeSettings(readStored<Partial<Settings>>(SETTINGS_KEY)));
  const [activities, setActivities] = useState<Activity[]>(() => {
    const saved = readStored<Activity[]>(ACTIVITY_KEY);
    return Array.isArray(saved) ? saved : [];
  });
  const [list, setList] = useState<ListName>("this_week");
  const [filters, setFilters] = useState<BoardFilters>(NO_FILTERS);
  const loadCount = useRef(0);

  const showSample = useCallback((sample: DonorData) => {
    setData(sample);
    setSource("sample");
    setWarnings(sample.warnings);
    setStatus(sample.donors.length > 0 ? "ready" : "empty");
  }, []);

  const showLoadError = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : "The sample files could not be loaded.");
    setStatus("error");
  }, []);

  /** The "Load sample data" and "Try again" buttons. */
  const loadSampleData = useCallback(() => {
    const mine = ++loadCount.current;
    setStatus("loading");
    setError(null);
    loadSample().then(
      (sample) => mine === loadCount.current && showSample(sample),
      (cause) => mine === loadCount.current && showLoadError(cause),
    );
  }, [showSample, showLoadError]);

  // On first load, open the sample files so the board is never blank.
  useEffect(() => {
    const mine = ++loadCount.current;
    loadSample().then(
      (sample) => mine === loadCount.current && showSample(sample),
      (cause) => mine === loadCount.current && showLoadError(cause),
    );
  }, [showSample, showLoadError]);

  /** Changes the log from whatever it holds right now, so an Undo clicked later never drops newer entries. */
  const changeActivities = useCallback((change: (current: Activity[]) => Activity[]) => {
    setActivities((current) => {
      const next = change(current);
      store(ACTIVITY_KEY, next);
      return next;
    });
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      store(SETTINGS_KEY, next);
      return next;
    });
  }, []);

  const resetFormula = useCallback(() => {
    setSettings((current) => {
      const next = { ...DEFAULT_SETTINGS, asOf: current.asOf, steps: current.steps };
      store(SETTINGS_KEY, next);
      return next;
    });
  }, []);

  /** Reads dropped files. Returns a sentence to show the person who dropped them. */
  const loadFiles = useCallback(
    async (files: File[]): Promise<{ ok: boolean; message: string; warnings: string[] }> => {
      try {
        const next = await readDroppedFiles(files);
        if (next.donors.length === 0) {
          return { ok: false, message: "No donor file was found in what you dropped. The board is unchanged.", warnings: next.warnings };
        }
        setData(next);
        setSource("files");
        setWarnings(next.warnings);
        setStatus("ready");
        // A newer export moves "today" forward, so gifts that arrived since are counted.
        if (next.latestGiftDate && next.latestGiftDate > settings.asOf) updateSettings({ asOf: next.latestGiftDate });
        const count = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
        return {
          ok: true,
          message: `Loaded ${count(next.donors.length, "donor")}, ${count(next.gifts.length, "gift")} and ${count(next.contacts.length, "contact")}.`,
          warnings: next.warnings,
        };
      } catch {
        return { ok: false, message: "Those files could not be read. Try saving them as CSV and dropping them again.", warnings: [] };
      }
    },
    [settings.asOf, updateSettings],
  );

  // Sliders move fast; let the page stay responsive while the lists are rebuilt.
  const liveSettings = useDeferredValue(settings);

  const model = useMemo(() => {
    if (!data) return null;
    const lists = buildCallLists(data, liveSettings);
    const everyone = buildCallLists(data, { ...liveSettings, quietDays: -1 }).all;
    return buildModel({ data, lists, everyone, settings: liveSettings, activities });
  }, [data, liveSettings, activities]);

  const columns = useMemo(() => (model ? buildColumns(model, list, filters) : []), [model, list, filters]);
  const counts = useMemo(() => (model ? waitingCounts(model) : { this_week: 0, thank_first: 0, for_director: 0 }), [model]);
  const owners = useMemo(() => (data ? ownersOf(data) : []), [data]);

  const stepOf = useCallback(
    (constituentId: string) => model?.progress.get(constituentId)?.step ?? settings.steps[0],
    [model, settings.steps],
  );

  /** Logs a call, an email or a card, and moves the card on if it should move. Returns the new step. */
  const logContact = useCallback(
    (constituentId: string, input: LogInput): { activity: Activity; moved: boolean } => {
      const current = stepOf(constituentId);
      // Someone who has already given stays in Donated; the contact is still logged.
      const step = current === STEP_DONATED ? current : stepAfterContact(settings.steps, current, input.result);
      const activity: Activity = {
        id: newActivityId(),
        constituent_id: constituentId,
        date: settings.asOf,
        step,
        channel: input.channel,
        result: input.channel === "called" ? input.result : null,
        notes: input.notes.trim(),
      };
      changeActivities((log) => [...log, activity]);
      return { activity, moved: step !== current };
    },
    [changeActivities, settings.asOf, settings.steps, stepOf],
  );

  /** Moves a card to another step by hand (dragged, or with the buttons in the pop-up). */
  const moveCard = useCallback(
    (constituentId: string, step: string, notes = ""): Activity | null => {
      if (stepOf(constituentId) === step) return null;
      const activity: Activity = {
        id: newActivityId(),
        constituent_id: constituentId,
        date: settings.asOf,
        step,
        channel: null,
        result: null,
        notes,
      };
      changeActivities((log) => [...log, activity]);
      return activity;
    },
    [changeActivities, settings.asOf, stepOf],
  );

  const undoActivity = useCallback((activityId: string) => changeActivities((log) => log.filter((a) => a.id !== activityId)), [changeActivities]);

  const clearActivities = useCallback(() => changeActivities(() => []), [changeActivities]);

  /** Adds a step just before Donated, which always stays last. */
  const addStep = useCallback(
    (name: string): boolean => {
      const clean = name.trim().replace(/\s+/g, " ");
      if (!clean || settings.steps.some((s) => s.toLowerCase() === clean.toLowerCase())) return false;
      const at = settings.steps.indexOf(STEP_DONATED);
      const steps = [...settings.steps];
      steps.splice(at === -1 ? steps.length : at, 0, clean);
      updateSettings({ steps });
      return true;
    },
    [settings.steps, updateSettings],
  );

  /** Removes a step staff added. Cards in it go back one step. */
  const removeStep = useCallback(
    (name: string) => {
      if (CORE_STEPS.includes(name)) return;
      const at = settings.steps.indexOf(name);
      if (at === -1) return;
      const previous = settings.steps[at - 1] ?? settings.steps[0];
      updateSettings({ steps: settings.steps.filter((s) => s !== name) });
      changeActivities((log) => log.map((a) => (a.step === name ? { ...a, step: previous } : a)));
    },
    [changeActivities, settings.steps, updateSettings],
  );

  return {
    status,
    error,
    warnings,
    data,
    source,
    settings,
    activities,
    model,
    lists: model?.source.lists ?? null,
    columns,
    counts,
    owners,
    list,
    setList,
    filters,
    setFilters,
    loadSampleData,
    loadFiles,
    updateSettings,
    resetFormula,
    logContact,
    moveCard,
    undoActivity,
    clearActivities,
    addStep,
    removeStep,
  };
}

export type Board = ReturnType<typeof useBoard>;
