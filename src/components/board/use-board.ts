"use client";

// Everything the screen remembers: the files that were read, the sliders, the activity log
// and the filters. The data and the formula come from src/lib/data and src/lib/logic.
// Nothing here leaves the browser. The activity log and the settings are kept in this
// browser's own storage so a refresh does not lose a morning of calls; donor files are not.

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Activity, CallResult, Channel, DonorData, EngineResult, ListName, Settings } from "@/types";
import { engineAnalyze, engineRerank, engineSample, engineSaveActivities, engineSaveLabels, engineState as askSavedState, checkFiles, loadSample, readDroppedFiles, type DonorLabels } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from "@/lib/logic";
import {
  buildColumns,
  buildModel,
  CORE_STEPS,
  NO_FILTERS,
  ownersOf,
  STEP_DONATED,
  STEP_THANKED,
  isDonatedStep,
  stepAfterContact,
  waitingCounts,
  type BoardFilters,
} from "./pipeline";

const ACTIVITY_KEY = "donors-to-call.activities.v1";
const SETTINGS_KEY = "donors-to-call.settings.v1";
const LABELS_KEY = "donors-to-call.labels.v1";
const NO_LABELS: DonorLabels = { all: [], byDonor: {} };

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

/** What the Python back end needs from the settings. The old formula's risk sliders are not sent: it does not use them. */
function forEngine(settings: Settings): Partial<Settings> {
  const { asOf, quietDays, thankMinAmount, thankAfterDays, listSize, topCount, organizationSlots, newDonorSlots } = settings;
  return { asOf, quietDays, thankMinAmount, thankAfterDays, listSize, topCount, organizationSlots, newDonorSlots, weights: { ...DEFAULT_WEIGHTS, ...(settings.weights ?? {}) } };
}

/** "off" = not running, so the browser's own formula is used. "scoring" = waiting for its answer. */
export type EngineState = "checking" | "off" | "scoring" | "on";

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
  const [labels, setLabels] = useState<DonorLabels>(() => {
    const saved = readStored<DonorLabels>(LABELS_KEY);
    return saved && Array.isArray(saved.all) && saved.byDonor ? saved : NO_LABELS;
  });
  const [list, setList] = useState<ListName>("this_week");
  const [filters, setFilters] = useState<BoardFilters>(NO_FILTERS);
  const loadCount = useRef(0);
  // The files loaded last, by what they are (donors, gifts, contacts, capacity), so a missing file can be
  // added on its own afterwards without dropping the others again.
  const keptFiles = useRef(new Map<string, File>());

  // The Python back end on this laptop. When it answers, its lists (the two-value formula and the models)
  // replace the browser's own. When it does not, nothing changes: the browser formula carries on.
  const [engine, setEngine] = useState<EngineResult | null>(null);
  const [engineState, setEngineState] = useState<EngineState>("checking");
  const engineAsk = useRef(0);
  const engineLoaded = useRef(false);
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  /** Asks the back end to score. Only the newest answer is kept, and it is dropped if other files were loaded meanwhile. */
  const askEngine = useCallback((ask: () => Promise<EngineResult | null>, loads: boolean) => {
    const mine = ++engineAsk.current;
    if (loads) {
      engineLoaded.current = false;
      setEngine(null);
    }
    setEngineState("scoring");
    ask().then((result) => {
      if (mine !== engineAsk.current) return;
      if (result) {
        engineLoaded.current = true;
        setEngine(result);
        setEngineState("on");
      } else {
        if (loads) engineLoaded.current = false;
        setEngine((current) => (loads ? null : current));
        setEngineState(engineLoaded.current ? "on" : "off");
      }
    });
  }, []);

  /** Loads the sample in the back end, then applies the sliders as they stand. */
  const engineLoadSample = useCallback(() => {
    askEngine(async () => ((await engineSample()) ? engineRerank(forEngine(settingsRef.current)) : null), true);
  }, [askEngine]);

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
    engineLoadSample();
    loadSample().then(
      (sample) => mine === loadCount.current && showSample(sample),
      (cause) => mine === loadCount.current && showLoadError(cause),
    );
  }, [showSample, showLoadError, engineLoadSample]);

  // On first load (and after a refresh), pick up where things were left. The helper program on this
  // laptop remembers the files loaded last, the log and the labels; if it has files, they come back
  // without being dropped again. Otherwise the sample opens, so the board is never blank.
  useEffect(() => {
    const mine = ++loadCount.current;
    const openSample = () => {
      engineLoadSample();
      loadSample().then(
        (sample) => mine === loadCount.current && showSample(sample),
        (cause) => mine === loadCount.current && showLoadError(cause),
      );
    };
    askSavedState().then((saved) => {
      if (mine !== loadCount.current) return;
      if (saved) {
        // The laptop's copy fills in anything this browser does not have (a cleared browser, or another one).
        setActivities((current) => {
          if (current.length > 0 || saved.activities.length === 0) return current;
          store(ACTIVITY_KEY, saved.activities);
          return saved.activities;
        });
        setLabels((current) => {
          if (current.all.length > 0 || saved.labels.all.length === 0) return current;
          store(LABELS_KEY, saved.labels);
          return saved.labels;
        });
      }
      if (saved?.loaded && saved.source === "files" && saved.data && saved.result) {
        engineAsk.current += 1; // drops any answer still on its way
        setData(saved.data);
        setSource("files");
        setWarnings(saved.data.warnings);
        setStatus(saved.data.donors.length > 0 ? "ready" : "empty");
        engineLoaded.current = true;
        setEngine(saved.result);
        setEngineState("on");
        const asOf = saved.result.lists.asOf;
        if (asOf) {
          setSettings((current) => {
            if (current.asOf === asOf) return current;
            const next = { ...current, asOf };
            store(SETTINGS_KEY, next);
            return next;
          });
        }
        return;
      }
      openSample();
    });
  }, [showSample, showLoadError, engineLoadSample]);

  /** Changes the log from whatever it holds right now, so an Undo clicked later never drops newer entries. */
  const changeActivities = useCallback((change: (current: Activity[]) => Activity[]) => {
    setActivities((current) => {
      const next = change(current);
      store(ACTIVITY_KEY, next);
      // The back end keeps the same log, so its export matches the screen. If it is off, nothing is lost.
      void engineSaveActivities(next);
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

  /** Saves the labels in this browser and on the laptop, so a refresh loses nothing. */
  const changeLabels = useCallback((change: (current: DonorLabels) => DonorLabels) => {
    setLabels((current) => {
      const next = change(current);
      store(LABELS_KEY, next);
      void engineSaveLabels(next);
      return next;
    });
  }, []);

  /** Puts a label on a donor, or takes it off. A new label is added to the list of labels. */
  const toggleLabel = useCallback(
    (constituentId: string, label: string) => {
      const clean = label.trim().replace(/\s+/g, " ").slice(0, 30);
      if (!clean) return;
      changeLabels((current) => {
        const known = current.all.find((l) => l.toLowerCase() === clean.toLowerCase()) ?? clean;
        const all = current.all.includes(known) ? current.all : [...current.all, known].slice(0, 30);
        if (!all.includes(known)) return current;
        const mine = current.byDonor[constituentId] ?? [];
        const next = mine.includes(known) ? mine.filter((l) => l !== known) : [...mine, known];
        const byDonor = { ...current.byDonor };
        if (next.length > 0) byDonor[constituentId] = next;
        else delete byDonor[constituentId];
        return { all, byDonor };
      });
    },
    [changeLabels],
  );

  /** Deletes a label everywhere. */
  const removeLabel = useCallback(
    (label: string) =>
      changeLabels((current) => ({
        all: current.all.filter((l) => l !== label),
        byDonor: Object.fromEntries(Object.entries(current.byDonor).map(([id, list]) => [id, list.filter((l) => l !== label)] as const).filter(([, list]) => list.length > 0)),
      })),
    [changeLabels],
  );

  const resetFormula = useCallback(() => {
    setSettings((current) => {
      const next = { ...DEFAULT_SETTINGS, weights: { ...DEFAULT_WEIGHTS }, asOf: current.asOf, steps: current.steps };
      store(SETTINGS_KEY, next);
      return next;
    });
  }, []);

  /** Reads dropped files. Returns a sentence to show the person who dropped them. */
  const loadFiles = useCallback(
    async (files: File[]): Promise<{ ok: boolean; message: string; warnings: string[] }> => {
      try {
        const mine = ++loadCount.current; // a sample still loading must not overwrite these files
        let next = await readDroppedFiles(files);
        let check = checkFiles(next);
        // Fill gaps with files loaded earlier: dropping just the missing file completes the set.
        const have = new Set(next.files.map((f) => f.kind));
        const earlier = [...keptFiles.current.entries()].filter(([kind]) => !have.has(kind as never)).map(([, file]) => file);
        let reused: string[] = [];
        if (earlier.length > 0 && (!check.ok || !have.has("contacts"))) {
          files = [...new Set([...files, ...earlier])];
          reused = [...new Set(earlier.map((f) => f.name))];
          next = await readDroppedFiles(files);
          check = checkFiles(next);
        }
        if (mine !== loadCount.current) return { ok: false, message: "Another set of files was loaded while these were being read.", warnings: [] };
        if (!check.ok) {
          // Remember what did arrive, so the missing file can be added by itself.
          for (const report of next.files) {
            const file = files.find((f) => report.fileName.startsWith(f.name));
            if (file && report.kind !== "unknown" && report.kind !== "appeals") keptFiles.current.set(report.kind, file);
          }
          const what = check.missingRequired.map((label) => `the ${label.toLowerCase()} file`).join(" and ");
          return {
            ok: false,
            message: `Not loaded yet: ${what} ${check.missingRequired.length > 1 ? "are" : "is"} missing. Drop ${check.missingRequired.length > 1 ? "them" : "it"} and the board will load.`,
            warnings: [check.summary, ...next.warnings],
          };
        }
        keptFiles.current = new Map();
        for (const report of next.files) {
          const file = files.find((f) => report.fileName.startsWith(f.name));
          if (file && report.kind !== "unknown" && report.kind !== "appeals") keptFiles.current.set(report.kind, file);
        }
        next.warnings = [...check.cautions, ...next.warnings.filter((w) => !/No contact log was found/.test(w))];
        if (reused.length > 0) next.warnings.unshift(`Also used ${reused.join(" and ")}, loaded earlier.`);
        setData(next);
        setSource("files");
        setWarnings(next.warnings);
        setStatus("ready");
        // A newer export moves "today" forward, so gifts that arrived since are counted.
        const asOf = next.latestGiftDate && next.latestGiftDate > settings.asOf ? next.latestGiftDate : settings.asOf;
        if (asOf !== settings.asOf) updateSettings({ asOf });
        askEngine(() => engineAnalyze(files, forEngine({ ...settingsRef.current, asOf })), true);
        return { ok: true, message: `Loaded. ${check.summary}`, warnings: next.warnings };
      } catch {
        return { ok: false, message: "Those files could not be read. Try saving them as CSV and dropping them again.", warnings: [] };
      }
    },
    [settings.asOf, updateSettings, askEngine],
  );

  // Sliders move fast; let the page stay responsive while the lists are rebuilt.
  const liveSettings = useDeferredValue(settings);

  // When a slider moves, ask the back end to re-rank. It answers in well under a second.
  const enginePayload = useMemo(() => JSON.stringify(forEngine(liveSettings)), [liveSettings]);
  const lastPayload = useRef<string | null>(null);
  useEffect(() => {
    if (!engineLoaded.current) {
      lastPayload.current = null;
      return;
    }
    if (lastPayload.current === null) {
      lastPayload.current = enginePayload; // the load itself already used these settings
      return;
    }
    if (lastPayload.current === enginePayload) return;
    lastPayload.current = enginePayload;
    const timer = setTimeout(() => askEngine(() => engineRerank(JSON.parse(enginePayload) as Partial<Settings>), false), 120);
    return () => clearTimeout(timer);
  }, [enginePayload, engine, askEngine]);

  const model = useMemo(() => {
    if (!data) return null;
    // The back end's lists when it has answered; otherwise the browser's own formula.
    const lists = engine?.lists ?? buildCallLists(data, liveSettings);
    const everyone = engine?.everyone ?? buildCallLists(data, { ...liveSettings, quietDays: -1 }).all;
    return buildModel({ data, lists, everyone, settings: liveSettings, activities, labels: labels.byDonor });
  }, [data, liveSettings, activities, engine, labels]);

  const columns = useMemo(() => (model ? buildColumns(model, list, filters) : []), [model, list, filters]);
  const counts = useMemo(() => (model ? waitingCounts(model) : { this_week: 0, thank_first: 0, for_director: 0, gave_this_year: 0 }), [model]);
  const owners = useMemo(() => (data ? ownersOf(data) : []), [data]);

  const stepOf = useCallback(
    (constituentId: string) => model?.progress.get(constituentId)?.step ?? settings.steps[0],
    [model, settings.steps],
  );

  /** Logs a call, an email or a card, and moves the card on if it should move. Returns the new step. */
  const logContact = useCallback(
    (constituentId: string, input: LogInput): { activity: Activity; moved: boolean } => {
      const current = stepOf(constituentId);
      // Someone who has given: reaching them is the thank-you, so the card moves on to Thanked.
      // A call nobody answered thanks nobody, so the card stays where it is.
      const reached = input.channel !== "called" || input.result !== "no_answer";
      const step = isDonatedStep(current) ? (current === STEP_DONATED && reached ? STEP_THANKED : current) : stepAfterContact(settings.steps, current, input.result);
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
    labels,
    toggleLabel,
    removeLabel,
    model,
    /** Donors on This week's list who have left the first column: reached, answered or gave. */
    reached: model ? (model.source.lists.thisWeek.length - counts.this_week) : 0,
    /** "on" when the Python back end is scoring the lists; "off" when the browser formula is. */
    engineState,
    modelReport: engine?.modelReport ?? null,
    tracking: engine?.tracking ?? null,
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
