"use client";

// Everything the screen remembers: the export that was read, the sliders, the activity log
// and the filters. The data and the ranking come from the Python back end on this computer: it reads the
// export and sends back what it read with the lists, so the screen never reads the files itself when it
// answers. Run from source with the back end off, the older browser formula (src/lib/data, src/lib/logic)
// stands in, under a banner. In the installed app there is no stand-in: the board says the engine is not
// answering and offers "Try again". Nothing here leaves this computer. The settings, the activity log, the labels and the assignments
// are kept twice: in this browser's own storage, and in files the back end keeps on this computer.
// The browser's storage belongs to one browser at one address, so the back end's files are the
// lasting copy; the browser's copy keeps the tool working when the back end is off.

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { Activity, Channel, ColumnQuestion, DonorData, EngineResult, IsoDate, LogResult, RankedDonor, Settings } from "@/types";
import {
  chooseSaved,
  engineDonor,
  engineLoad,
  engineRerank,
  engineSample,
  engineSaveActivities,
  engineSaveAssignments,
  engineSaveLabels,
  engineSaveSettings,
  engineState as askSavedState,
  ENGINE_SERVES_PAGE,
  engineSaveColumnMap,
  engineForgetColumnMaps,
  rerankAfterLoad,
  saveFailed,
  whatToOpen,
  checkFiles,
  loadSample,
  notLoadedMessage,
  readDroppedFiles,
  type DonorLabels,
  type EngineState as SavedState,
  type SaveOutcome,
} from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from "@/lib/logic";
import {
  buildColumns,
  buildModel,
  CORE_STEPS,
  NO_FILTERS,
  NOBODY,
  assigneesOf,
  stepAfterLog,
  waitingCount,
  type BoardFilters,
} from "./pipeline";
import { everyoneOf, keptEarlierNote, withEngineData } from "./engine-answer";
import { listDateOf, savedAsOf, todayIso } from "./wording";

const ACTIVITY_KEY = "donors-to-call.activities.v1";
const SETTINGS_KEY = "donors-to-call.settings.v1";
const LABELS_KEY = "donors-to-call.labels.v1";
const NO_LABELS: DonorLabels = { all: [], byDonor: {} };
// Who each donor was assigned to in this tool, and the "Assigned to" choice. The assignments are also saved
// by the back end in a file of their own (backend/data/saved.py), which no export reads, so a staff
// member's name never reaches an export. The "Assigned to" choice stays in this browser only.
const ASSIGNMENTS_KEY = "donors-to-call.assignments.v1";
const ASSIGNEE_FILTER_KEY = "donors-to-call.assignee-filter.v1";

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

type Assignments = Record<string, string | null>;
/** How long to wait after the last settings change before saving it on this computer. Sliders fire many times a second. */
const SAVE_SETTINGS_AFTER_MS = 250;
/** While the back end is still reading back the files loaded last, how often to ask again. */
const ASK_AGAIN_AFTER_MS = 2000;
/** The notes box holds at most this much (the back end's limit too). */
export const MAX_NOTES = 2000;
/** The four things saved on this computer. */
type SavedKind = "settings" | "assignments" | "activities" | "labels";
const NOT_SAVED_TOAST = "changes-not-saved";

// The saved copies as they should be, or null for anything that is not the right shape.
function asSettings(value: unknown): Partial<Settings> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Partial<Settings>) : null;
}
function asActivities(value: unknown): Activity[] | null {
  return Array.isArray(value) ? (value as Activity[]) : null;
}
function asLabels(value: unknown): DonorLabels | null {
  const labels = value as DonorLabels | null;
  return labels && typeof labels === "object" && Array.isArray(labels.all) && labels.byDonor && typeof labels.byDonor === "object" ? labels : null;
}
function asAssignments(value: unknown): Assignments | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Assignments) : null;
}

/** What the Python back end needs from the settings. asOf is "today" unless staff picked a date. */
function forEngine(settings: Settings): Partial<Settings> {
  const { asOf, quietDays, thankMinAmount, thankAfterDays, listSize, topCount, organizationSlots, newDonorSlots } = settings;
  // The thank-you call amount decides which new gifts are for the CEO.
  const bigGiftAmount = settings.bigGiftAmount ?? DEFAULT_SETTINGS.bigGiftAmount;
  return { asOf, quietDays, thankMinAmount, thankAfterDays, listSize, topCount, organizationSlots, newDonorSlots, bigGiftAmount, weights: { ...DEFAULT_WEIGHTS, ...(settings.weights ?? {}) } };
}

/** "off" = not running (run from source, the browser's own formula is used). "scoring" = waiting for its answer. */
export type EngineState = "checking" | "off" | "scoring" | "on";

/** The screen's starting settings: the list is for today. (The browser formula's own defaults keep a fixed
 *  date, for its tests.) */
export const SCREEN_DEFAULTS: Settings = { ...DEFAULT_SETTINGS, asOf: "today", asOfSetByHand: false, steps: CORE_STEPS };

/** Saved settings laid over the defaults, so a setting added later still has a value. A list date saved by an
 *  older version (which set it by itself) becomes "today" (see savedAsOf). */
export function mergeSettings(saved: Partial<Settings> | null): Settings {
  if (!saved) return { ...SCREEN_DEFAULTS };
  // The board always has the same five columns.
  return { ...SCREEN_DEFAULTS, ...saved, risk: { ...DEFAULT_SETTINGS.risk, ...(saved.risk ?? {}) }, ...savedAsOf(saved), steps: CORE_STEPS };
}

/** Said when the installed app's engine does not answer. */
export const ENGINE_NOT_ANSWERING =
  "The tool's engine is not answering, so the list cannot be shown. Click Try again. If it keeps happening, close the tool and open it again.";

/** What the person who dropped files is told when the engine read them but some are missing. */
function notLoadedText(result: EngineResult): string {
  const missing = result.fileCheck?.missingRequired ?? [];
  if (missing.length === 0) return "Not loaded: the export could not be used.";
  const what = missing.map((label) => (label === "Gifts" ? "the gifts" : label === "Donors" ? "the donors" : label.toLowerCase())).join(" and ");
  return `Not loaded: ${what} could not be found in this export. Check it is the Raiser's Edge gift export, with one row per gift.`;
}

// Today's date, read in the browser only (never while the page is built), and looked at again each minute so a
// board left open past midnight moves on to the new day.
const everyMinute = (changed: () => void) => {
  const timer = setInterval(changed, 60_000);
  return () => clearInterval(timer);
};
const noDateYet = () => "";

let activityCounter = 0;
function newActivityId(): string {
  activityCounter += 1;
  return `a${Date.now().toString(36)}${activityCounter.toString(36)}`;
}

export interface LogInput {
  /** null with result "promised": the donor said they will give, however that was heard. */
  channel: Channel | null;
  result: LogResult | null;
  notes: string;
  /** With result "promised": the day to follow up. */
  followUpOn?: IsoDate | null;
}

/** An export the back end could not read without help: the files, and its questions. */
export interface ColumnAsk {
  files: File[];
  questions: ColumnQuestion[];
}

export function useBoard() {
  const [status, setStatus] = useState<BoardStatus>("loading");
  // Run from source with the back end off: the files as the browser read them, for the older formula.
  const [browserData, setBrowserData] = useState<DonorData | null>(null);
  const [browserWarnings, setBrowserWarnings] = useState<string[]>([]);
  const [source, setSource] = useState<DataSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An export whose donor ID, gift date or amount column was not recognised: the board asks which is which.
  const [columnAsk, setColumnAsk] = useState<ColumnAsk | null>(null);
  // The saved log and sliders come back from this browser's storage. The first thing on screen
  // is the loading board either way, so reading them here cannot make the page flicker.
  const [settings, setSettings] = useState<Settings>(() => mergeSettings(asSettings(readStored(SETTINGS_KEY))));
  const [activities, setActivities] = useState<Activity[]>(() => asActivities(readStored(ACTIVITY_KEY)) ?? []);
  const [labels, setLabels] = useState<DonorLabels>(() => asLabels(readStored(LABELS_KEY)) ?? NO_LABELS);
  const [assignments, setAssignments] = useState<Assignments>(() => asAssignments(readStored(ASSIGNMENTS_KEY)) ?? {});
  const [filters, setFiltersState] = useState<BoardFilters>(() => {
    const owner = readStored<string>(ASSIGNEE_FILTER_KEY);
    return typeof owner === "string" && owner ? { ...NO_FILTERS, owner } : NO_FILTERS;
  });
  /** Sets the filters. The "Assigned to" choice is remembered in this browser, like the settings. */
  const setFilters = useCallback((next: BoardFilters) => {
    setFiltersState(next);
    store(ASSIGNEE_FILTER_KEY, next.owner);
  }, []);
  const loadCount = useRef(0);
  // The export dropped last, so "Choose the columns again" can read it again without asking for it.
  const lastDropped = useRef<File[] | null>(null);

  // The Python back end on this laptop: its answer holds the data it read and the lists it ranked.
  const [engine, setEngine] = useState<EngineResult | null>(null);
  const engineRef = useRef<EngineResult | null>(null);
  const [engineState, setEngineState] = useState<EngineState>("checking");
  const engineAsk = useRef(0);
  // The settings (forEngine as JSON) the lists on screen were ranked with. When the sliders differ, the
  // re-rank effect below asks again.
  const rankedWith = useRef<string | null>(null);
  // The settings and the assignments as they stand this instant. Each is changed in one place only
  // (commitSettings, commitAssignments), which moves the ref first: a ranking asked for in the same
  // tick as a change then uses the new values, not the ones from the last time the screen was drawn.
  const settingsRef = useRef(settings);
  const assignmentsRef = useRef(assignments);
  // Done once the back end has said what it has saved (or has not answered) and the saved copies have been
  // chosen. Files dropped before that wait for it: otherwise a browser with nothing saved would send its
  // empty settings and log to the disk, over the ones kept there.
  const savedReady = useRef<Promise<void> | null>(null);
  const savedChosen = useRef(false);
  // Asks the back end to rank again once a newly logged contact has reached its disk (set further down).
  const afterActivitiesSaved = useRef<() => void>(() => {});

  // Every save to this computer goes through saveToDisk, which notices when one fails. A failed save is tried
  // again, with the newest copy, at the next change of anything. Until one gets through, `notSaved` is true
  // and the board says so: in the installed app the disk is the only lasting copy.
  const latestToSave = useRef<Partial<Record<SavedKind, unknown>>>({});
  const failingSaves = useRef(new Set<SavedKind>());
  const [notSaved, setNotSaved] = useState(false);
  const saveToDisk = useCallback((kind: SavedKind, value: unknown) => {
    latestToSave.current[kind] = value;
    for (const which of [kind, ...[...failingSaves.current].filter((k) => k !== kind)]) {
      const sent = latestToSave.current[which];
      const sending: Promise<SaveOutcome> =
        which === "settings"
          ? engineSaveSettings(sent as Settings)
          : which === "assignments"
            ? engineSaveAssignments(sent as Assignments)
            : which === "activities"
              ? engineSaveActivities(sent as Activity[])
              : engineSaveLabels(sent as DonorLabels);
      void sending.then((outcome) => {
        if (latestToSave.current[which] !== sent) return; // a newer copy is on its way: its answer decides
        if (saveFailed(outcome, ENGINE_SERVES_PAGE)) failingSaves.current.add(which);
        else failingSaves.current.delete(which);
        setNotSaved(failingSaves.current.size > 0);
        // The back end counts logged calls, emails and letters when it ranks (the quiet period), so a contact
        // just logged takes effect once the log is on its disk.
        if (which === "activities" && outcome === "saved") afterActivitiesSaved.current();
      });
    }
  }, []);
  useEffect(() => {
    if (notSaved)
      toast.warning("Your changes are not being saved", {
        id: NOT_SAVED_TOAST,
        duration: Infinity,
        description: "Keep this window open. The tool will try again with your next change.",
      });
    else toast.dismiss(NOT_SAVED_TOAST);
  }, [notSaved]);

  // Saving the settings on this computer waits for the sliders to stop. The newest settings win.
  const settingsToSave = useRef<Settings | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveSettingsNow = useCallback(() => {
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const waiting = settingsToSave.current;
    settingsToSave.current = null;
    if (waiting) saveToDisk("settings", waiting);
  }, [saveToDisk]);
  // A change made just before the page is hidden, closed or refreshed is still saved. The app's window may
  // not send every one of these as it closes, so all three are listened to; the first one saves.
  useEffect(() => {
    const whenHidden = () => {
      if (document.visibilityState === "hidden") saveSettingsNow();
    };
    window.addEventListener("pagehide", saveSettingsNow);
    window.addEventListener("beforeunload", saveSettingsNow);
    document.addEventListener("visibilitychange", whenHidden);
    return () => {
      window.removeEventListener("pagehide", saveSettingsNow);
      window.removeEventListener("beforeunload", saveSettingsNow);
      document.removeEventListener("visibilitychange", whenHidden);
      saveSettingsNow();
    };
  }, [saveSettingsNow]);

  /** The one place the settings change: on screen, in this browser's storage and (shortly) on this computer. */
  const commitSettings = useCallback(
    (next: Settings) => {
      settingsRef.current = next;
      setSettings(next);
      store(SETTINGS_KEY, next);
      settingsToSave.current = next;
      if (saveTimer.current !== null) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(saveSettingsNow, SAVE_SETTINGS_AFTER_MS);
    },
    [saveSettingsNow],
  );

  /** The one place the assignments change. The whole map is saved: it is small. */
  const commitAssignments = useCallback(
    (next: Assignments) => {
      assignmentsRef.current = next;
      setAssignments(next);
      store(ASSIGNMENTS_KEY, next);
      saveToDisk("assignments", next);
    },
    [saveToDisk],
  );

  /** Shows the back end's answer: its data and its lists. `rankedPayload` is the settings it was ranked with. */
  const showEngine = useCallback((answer: EngineResult, from: DataSource, rankedPayload: string) => {
    // Keeps the files as read from the answer before when this one has none, and makes the short rows safe to use.
    const result = withEngineData(answer, engineRef.current);
    if (!result) {
      engineRef.current = null;
      setEngine(null);
      setError(ENGINE_NOT_ANSWERING);
      setStatus("error");
      setEngineState("off");
      return;
    }
    engineRef.current = result;
    rankedWith.current = rankedPayload;
    setEngine(result);
    setBrowserData(null);
    setBrowserWarnings([]);
    setSource(from);
    setError(null);
    setEngineState("on");
    setStatus(result.data.donors.length > 0 ? "ready" : "empty");
  }, []);

  /** The board cannot be shown: the installed app's engine is not answering, or the sample could not be read. */
  const showError = useCallback((message: string) => {
    engineRef.current = null;
    setEngine(null);
    setError(message);
    setStatus("error");
    setEngineState("off");
  }, []);

  /** Run from source with the back end off: the browser reads the files and ranks them with the older formula. */
  const showBrowser = useCallback((data: DonorData, from: DataSource, warnings: string[]) => {
    engineRef.current = null;
    rankedWith.current = null;
    setEngine(null);
    setBrowserData(data);
    setBrowserWarnings(warnings);
    setSource(from);
    setError(null);
    setEngineState("off");
    setStatus(data.donors.length > 0 ? "ready" : "empty");
  }, []);

  /** Asks the back end to rank again with the settings on screen. Only the newest answer is kept, and it is
   *  dropped if other files were loaded meanwhile. If it does not answer, the lists on screen stay. */
  const rerank = useCallback(() => {
    if (!engineRef.current) return;
    const mine = ++engineAsk.current;
    const loads = loadCount.current;
    const payload = JSON.stringify(forEngine(settingsRef.current));
    rankedWith.current = payload;
    setEngineState("scoring");
    engineRerank(JSON.parse(payload) as Partial<Settings>).then((result) => {
      if (mine !== engineAsk.current || loads !== loadCount.current) return;
      // /rank does not send the files again: the ones already on screen are kept.
      const ready = result ? withEngineData(result, engineRef.current) : null;
      if (ready) {
        engineRef.current = ready;
        setEngine(ready);
      }
      setEngineState(engineRef.current ? "on" : "off");
    });
  }, []);
  useEffect(() => {
    afterActivitiesSaved.current = rerank;
  }, [rerank]);

  /** Opens the sample: from the back end, ranked with the sliders as they stand. Run from source with the back
   *  end off, the browser reads it instead. In the installed app, a back end that does not answer is an error. */
  const openSample = useCallback(
    async (mine: number) => {
      setEngineState("scoring");
      const first = await engineSample();
      if (mine !== loadCount.current) return;
      if (first) {
        const payload = JSON.stringify(forEngine(settingsRef.current));
        const again = await engineRerank(JSON.parse(payload) as Partial<Settings>);
        if (mine !== loadCount.current) return;
        // The re-rank has no files in it: they come from the first answer.
        const ranked = again ? (withEngineData(again, first) ?? first) : first;
        showEngine(ranked, "sample", ranked === first ? "" : payload);
        return;
      }
      if (ENGINE_SERVES_PAGE) return showError(ENGINE_NOT_ANSWERING);
      try {
        const sample = await loadSample();
        if (mine === loadCount.current) showBrowser(sample, "sample", sample.warnings);
      } catch (cause) {
        if (mine === loadCount.current) showError(cause instanceof Error ? cause.message : "The sample files could not be loaded.");
      }
    },
    [showEngine, showError, showBrowser],
  );

  /** The "Load sample data" button. */
  const loadSampleData = useCallback(() => {
    const mine = ++loadCount.current;
    setStatus("loading");
    setError(null);
    void openSample(mine);
  }, [openSample]);

  /** Picks, once, which saved copy of the settings, log, labels and assignments to use (see chooseSaved). */
  const chooseSavedCopies = useCallback(
    (saved: SavedState) => {
      if (savedChosen.current) return;
      savedChosen.current = true;
      // Each thing is kept in this browser and on this computer's disk: chooseSaved picks which to show.
      // The browser's copies are read here, as they stand now. Nothing can have changed them since the page
      // opened: the board is not on screen yet, and dropped files wait for this (savedReady).
      // `saved.saved` tells "saved, and empty now" from "never saved", so an emptied log stays empty.
      const ever = saved.saved ?? {};
      {
        const browser = asSettings(readStored(SETTINGS_KEY));
        const choice = chooseSaved(browser, asSettings(saved.settings), ENGINE_SERVES_PAGE, ever.settings);
        if (choice.from === "disk") {
          // Straight into the ref as well, so the ranking asked for below uses these and not the old ones.
          const next = mergeSettings(choice.value);
          settingsRef.current = next;
          setSettings(next);
          store(SETTINGS_KEY, next);
        } else if (choice.seedDisk) saveToDisk("settings", mergeSettings(choice.value));
      }
      {
        const browser = asAssignments(readStored(ASSIGNMENTS_KEY));
        const choice = chooseSaved(browser, asAssignments(saved.assignments), ENGINE_SERVES_PAGE, ever.assignments);
        if (choice.from === "disk" && choice.value) {
          assignmentsRef.current = choice.value;
          setAssignments(choice.value);
          store(ASSIGNMENTS_KEY, choice.value);
        } else if (choice.seedDisk && choice.value) saveToDisk("assignments", choice.value);
      }
      {
        const browser = asActivities(readStored(ACTIVITY_KEY));
        const choice = chooseSaved(browser, asActivities(saved.activities), ENGINE_SERVES_PAGE, ever.activities);
        if (choice.from === "disk" && choice.value) {
          setActivities(choice.value);
          store(ACTIVITY_KEY, choice.value);
        } else if (choice.seedDisk && choice.value) saveToDisk("activities", choice.value);
      }
      {
        const browser = asLabels(readStored(LABELS_KEY));
        const choice = chooseSaved(browser, asLabels(saved.labels), ENGINE_SERVES_PAGE, ever.labels);
        if (choice.from === "disk" && choice.value) {
          setLabels(choice.value);
          store(LABELS_KEY, choice.value);
        } else if (choice.seedDisk && choice.value) saveToDisk("labels", choice.value);
      }
    },
    [saveToDisk],
  );

  // On first load (and after a refresh, or "Try again"), pick up where things were left. The back end on this
  // computer remembers the export loaded last, the settings, the log, the labels and the assignments; if it has
  // an export, it comes back without being dropped again. Otherwise the sample opens, so the board is never blank.
  const askAgain = useRef<ReturnType<typeof setTimeout> | null>(null);
  const beginOpen = useCallback(() => {
    const mine = ++loadCount.current;
    if (askAgain.current !== null) clearTimeout(askAgain.current);
    let chosen = () => {};
    if (!savedChosen.current)
      savedReady.current = new Promise<void>((resolve) => {
        chosen = resolve;
      });
    // What to show once the back end has said what it holds. While it is still reading back the export loaded
    // last, the loading board stays up and it is asked again: the sample must never be opened over it.
    const open = (saved: SavedState | null) => {
      if (mine !== loadCount.current) return;
      if (saved === null) {
        // Not answering. The installed app has nothing else to show; run from source, the browser stands in.
        if (ENGINE_SERVES_PAGE) return showError(ENGINE_NOT_ANSWERING);
        return void openSample(mine);
      }
      const next = whatToOpen(saved);
      if (next === "wait") {
        askAgain.current = setTimeout(() => void askSavedState().then(open), ASK_AGAIN_AFTER_MS);
        return;
      }
      if (next === "sample" || !saved.result) return void openSample(mine);
      // The answer's own data has everything (the /state copy lacks the unrecognised-words report).
      const result: EngineResult = { ...saved.result, data: saved.result.data ?? saved.data! };
      showEngine(result, "files", "");
      // The saved lists were ranked with whatever settings the back end had at the time (the disk's, after a
      // restart, and the date it was then). They are ranked again with exactly what is shown, for today. It
      // takes well under a second, and the saved lists stay on screen meanwhile.
      rerank();
    };
    askSavedState().then((saved) => {
      if (mine !== loadCount.current) return chosen();
      try {
        if (saved) chooseSavedCopies(saved);
      } finally {
        chosen(); // even if something above failed, dropped files must not wait for ever
      }
      open(saved);
    });
  }, [chooseSavedCopies, openSample, rerank, showEngine, showError]);

  /** "Try again": shows the loading board and asks the back end again from the start. */
  const openBoard = useCallback(() => {
    setStatus("loading");
    setError(null);
    setEngineState("checking");
    beginOpen();
  }, [beginOpen]);

  // The page has just opened: the loading board is already showing.
  useEffect(() => {
    beginOpen();
    return () => {
      if (askAgain.current !== null) clearTimeout(askAgain.current);
    };
  }, [beginOpen]);

  /** Changes the log from whatever it holds right now, so an Undo clicked later never drops newer entries. */
  const changeActivities = useCallback(
    (change: (current: Activity[]) => Activity[]) => {
      setActivities((current) => {
        const next = change(current);
        store(ACTIVITY_KEY, next);
        // The back end keeps the same log, so its export matches the screen. A failed save shows a warning.
        // Once it is saved, the lists are ranked again (see saveToDisk).
        saveToDisk("activities", next);
        return next;
      });
    },
    [saveToDisk],
  );

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      commitSettings({ ...settingsRef.current, ...patch });
    },
    [commitSettings],
  );

  /** Saves the labels in this browser and on the laptop, so a refresh loses nothing. */
  const changeLabels = useCallback(
    (change: (current: DonorLabels) => DonorLabels) => {
      setLabels((current) => {
        const next = change(current);
        store(LABELS_KEY, next);
        saveToDisk("labels", next);
        return next;
      });
    },
    [saveToDisk],
  );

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

  /** Assigns a donor to a person (or to nobody, with null), on this computer only. `exportOwner` is the export's
   *  value: choosing it again takes the tool's assignment back. Saved in this browser and by the back end, in a
   *  file no export reads; nothing is written to the food bank's own export. */
  const assignDonor = useCallback(
    (constituentId: string, name: string | null, exportOwner: string | null) => {
      const clean = name === null ? null : name.trim().replace(/\s+/g, " ").slice(0, 40) || null;
      const next = { ...assignmentsRef.current };
      if (clean === (exportOwner || null)) delete next[constituentId];
      else next[constituentId] = clean;
      commitAssignments(next);
    },
    [commitAssignments],
  );

  const resetFormula = useCallback(() => {
    const current = settingsRef.current;
    commitSettings({ ...SCREEN_DEFAULTS, weights: { ...DEFAULT_WEIGHTS }, asOf: current.asOf, asOfSetByHand: current.asOfSetByHand, steps: current.steps });
  }, [commitSettings]);

  /** "Show the list as of" in Settings: a date staff picked, or back to today. */
  const setListDate = useCallback(
    (date: string | "today") => {
      const today = todayIso();
      if (date === "today" || date === today) updateSettings({ asOf: "today", asOfSetByHand: false });
      else if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date < today) updateSettings({ asOf: date, asOfSetByHand: true });
    },
    [updateSettings],
  );

  /** Reads a dropped export. Returns a sentence to show the person who dropped it. */
  const loadFiles = useCallback(
    async (files: File[]): Promise<{ ok: boolean; message: string; warnings: string[]; newGifts?: string | null }> => {
      try {
        await savedReady.current; // the saved settings and log are chosen first (see savedReady)
        const mine = ++loadCount.current; // a sample still loading must not overwrite these files
        lastDropped.current = files;
        const payload = JSON.stringify(forEngine(settingsRef.current));
        setEngineState("scoring");
        const answer = await engineLoad(files, JSON.parse(payload) as Partial<Settings>);
        const stale = { ok: false, message: "Another export was loaded while this one was being read.", warnings: [] };
        if (mine !== loadCount.current) return stale;
        const settle = () => setEngineState(engineRef.current ? "on" : "off");
        if (answer.kind === "ok") {
          const result = answer.result;
          if (!result.fileCheck?.ok) {
            settle();
            // The board from the files loaded before stays as it was: say so, so nobody thinks it was emptied.
            const kept = keptEarlierNote(result);
            if (result.needsColumns?.length) {
              setColumnAsk({ files, questions: result.needsColumns });
              return { ok: false, message: "Tell the tool which columns to use", warnings: ["It could not recognise some of the columns in this export. Pick them in the window that opened.", ...kept] };
            }
            return { ok: false, message: notLoadedText(result), warnings: [...kept, ...result.warnings] };
          }
          setColumnAsk(null);
          showEngine(result, "files", payload);
          return { ok: true, message: `Loaded. ${result.fileCheck.summary}`, warnings: result.warnings, newGifts: result.newGiftsSummary?.text ?? null };
        }
        if (answer.kind === "refused") {
          settle();
          return { ok: false, message: "The export was not loaded", warnings: [answer.message] };
        }
        // The back end did not answer.
        if (ENGINE_SERVES_PAGE) {
          settle();
          return { ok: false, message: "The export was not loaded", warnings: ["The tool's engine is not answering. Close the tool, open it again, and drop the export again."] };
        }
        // Run from source with the back end off: the browser reads the files for the older formula.
        const next = await readDroppedFiles(files);
        if (mine !== loadCount.current) return stale;
        const check = checkFiles(next);
        if (!check.ok) {
          settle();
          return { ok: false, message: notLoadedMessage(check), warnings: [check.summary, ...next.warnings] };
        }
        const warnings = [...check.cautions, ...next.warnings];
        showBrowser(next, "files", warnings);
        return { ok: true, message: `Loaded with the simple ranking. ${check.summary}`, warnings };
      } catch {
        return { ok: false, message: "That export could not be read. Try saving it as CSV and dropping it again.", warnings: [] };
      }
    },
    [showEngine, showBrowser],
  );

  /** "Use these columns": saves which column is which for each table asked about, then loads the export again. */
  const saveColumns = useCallback(
    async (answers: { signature: string; mapping: Record<string, string> }[]): Promise<{ ok: boolean; message: string; warnings: string[]; columnsSaved: boolean; newGifts?: string | null }> => {
      const ask = columnAsk;
      if (!ask) return { ok: false, message: "There is nothing to save.", warnings: [], columnsSaved: false };
      for (const { signature, mapping } of answers) {
        const saved = await engineSaveColumnMap(signature, mapping);
        if (!saved.ok) return { ok: false, message: saved.message, warnings: [], columnsSaved: false };
      }
      setColumnAsk(null);
      return { ...(await loadFiles(ask.files)), columnsSaved: true };
    },
    [columnAsk, loadFiles],
  );
  const dismissColumns = useCallback(() => setColumnAsk(null), []);

  /** "Choose the columns again" in Settings: forgets the saved column choices, then reads the export dropped last
   *  again (the tool then asks which column is which if it cannot tell). */
  const chooseColumnsAgain = useCallback(async (): Promise<{ ok: boolean; message: string; warnings: string[] }> => {
    const forgot = await engineForgetColumnMaps();
    if (!forgot.ok) return { ok: false, message: forgot.message, warnings: [] };
    const files = lastDropped.current;
    if (!files) return { ok: true, message: "The saved column choices were cleared. Drop the export again and the tool will ask which column is which.", warnings: [] };
    return loadFiles(files);
  }, [loadFiles]);

  // Sliders move fast; let the page stay responsive while the lists are rebuilt.
  const liveSettings = useDeferredValue(settings);

  // When a slider moves, ask the back end to rank again. It answers in well under a second. This also catches a
  // slider moved while an export was being read: the lists are then ranked again with what is on screen now.
  const enginePayload = useMemo(() => JSON.stringify(forEngine(liveSettings)), [liveSettings]);
  useEffect(() => {
    if (!engine || !rerankAfterLoad(rankedWith.current, enginePayload)) return;
    const timer = setTimeout(rerank, 120);
    return () => clearTimeout(timer);
  }, [enginePayload, engine, rerank]);

  // The date the list is for: the back end's own, or (with the browser formula) the date in the settings.
  const today = useSyncExternalStore(everyMinute, todayIso, noDateYet);
  const listDate = engine?.asOf ?? listDateOf(liveSettings.asOf, today);
  const data = engine?.data ?? browserData;

  const model = useMemo(() => {
    if (!data) return null;
    const dated = { ...liveSettings, asOf: listDate };
    // The back end's lists when it has answered; otherwise (run from source, back end off) the browser's own formula.
    const lists = engine?.lists ?? buildCallLists(data, dated);
    const everyone = engine ? everyoneOf(engine) : buildCallLists(data, { ...dated, quietDays: -1 }).all;
    return buildModel({ data, lists, everyone, settings: dated, activities, labels: labels.byDonor, assignments, newGiftDonors: engine?.newGiftDonors ?? [] });
  }, [data, liveSettings, listDate, activities, engine, labels, assignments]);

  const assignees = useMemo(() => (model ? assigneesOf(model) : { names: [], nobody: 0 }), [model]);
  // The remembered choice shows once the board is built (so the first render matches the server's), and a
  // choice nobody on this board has any more (other files were loaded) falls back to Everyone.
  const owner = !model ? "all" : filters.owner === "all" || filters.owner === NOBODY || assignees.names.some((a) => a.name === filters.owner) ? filters.owner : "all";
  const shownFilters = useMemo(() => (owner === filters.owner ? filters : { ...filters, owner }), [filters, owner]);
  const columns = useMemo(() => (model ? buildColumns(model, shownFilters) : []), [model, shownFilters]);
  const counts = useMemo(() => (model ? waitingCount(model, owner) : { waiting: 0, reached: 0 }), [model, owner]);

  const stepOf = useCallback(
    (constituentId: string) => model?.progress.get(constituentId)?.step ?? settings.steps[0],
    [model, settings.steps],
  );

  /**
   * Logs a call, an email, a card or a promise, dated today, and moves the card on if it should move (stepAfterLog).
   * `currentStep` is the column the card is shown in (a new gift shows in Donated before anything is logged).
   */
  const logContact = useCallback(
    (constituentId: string, input: LogInput, currentStep?: string): { activity: Activity; moved: boolean } => {
      const current = currentStep ?? stepOf(constituentId);
      const promised = input.result === "promised";
      const step = stepAfterLog(settings.steps, current, input.channel, input.result);
      const activity: Activity = {
        id: newActivityId(),
        constituent_id: constituentId,
        date: todayIso(),
        step,
        channel: input.channel,
        result: promised || input.channel === "called" ? input.result : null,
        ...(promised && input.followUpOn ? { follow_up_on: input.followUpOn } : {}),
        notes: input.notes.trim().slice(0, MAX_NOTES),
      };
      changeActivities((log) => [...log, activity]);
      return { activity, moved: step !== current };
    },
    [changeActivities, settings.steps, stepOf],
  );

  /** Moves a card to another step by hand (dragged, or with the buttons in the pop-up), dated today. */
  const moveCard = useCallback(
    (constituentId: string, step: string, notes = "", currentStep?: string): Activity | null => {
      if ((currentStep ?? stepOf(constituentId)) === step) return null;
      const activity: Activity = {
        id: newActivityId(),
        constituent_id: constituentId,
        date: todayIso(),
        step,
        channel: null,
        result: null,
        notes: notes.slice(0, MAX_NOTES),
      };
      changeActivities((log) => [...log, activity]);
      return activity;
    },
    [changeActivities, stepOf],
  );

  /** Changes the notes on an entry already logged (the notes box after a one-click log), so no second entry is made. */
  const editNotes = useCallback(
    (activityId: string, notes: string) => {
      const clean = notes.slice(0, MAX_NOTES);
      changeActivities((log) => (log.some((a) => a.id === activityId && a.notes !== clean) ? log.map((a) => (a.id === activityId ? { ...a, notes: clean } : a)) : log));
    },
    [changeActivities],
  );

  /** Everything worked out for one donor, for an opened card (the lists carry short rows). null with the browser formula. */
  const loadDetail = useCallback(async (constituentId: string): Promise<RankedDonor | null> => (engineRef.current ? engineDonor(constituentId) : null), []);

  const undoActivity = useCallback((activityId: string) => changeActivities((log) => log.filter((a) => a.id !== activityId)), [changeActivities]);

  const clearActivities = useCallback(() => changeActivities(() => []), [changeActivities]);

  return {
    status,
    error,
    /** Every note about the export and the ranking, in plain sentences: the back end's, or the browser's. */
    warnings: engine ? engine.warnings : browserWarnings,
    /** Words the reader did not know, by what they are (back end only). */
    unrecognised: engine?.data.unrecognised ?? null,
    /** true while a change could not be saved on this computer (the board shows a warning until one gets through). */
    notSaved,
    data,
    source,
    settings,
    /** The date the list is for, and today's date on this computer. */
    listDate,
    today,
    /** true when the list is for today. */
    isToday: engine ? engine.asOfIsToday : listDate === today,
    setListDate,
    activities,
    labels,
    toggleLabel,
    removeLabel,
    model,
    /** Donors who have left the first column: reached, answered or gave. */
    reached: counts.reached,
    /** "on" when the Python back end is scoring the lists; "off" when it is not answering. */
    engineState,
    /** true while the back end's lists are in use, including while it re-ranks after a settings change. */
    engineReady: engine !== null,
    /** Run from source with the back end off: the older browser formula is in use. Show the banner. */
    simpleRanking: engine === null && browserData !== null,
    modelReport: engine?.modelReport ?? null,
    tracking: engine?.tracking ?? null,
    lists: model?.source.lists ?? null,
    columns,
    /** Donors still in the first column, for the person chosen in "Assigned to" (everyone by default). */
    waiting: counts.waiting,
    /** The "Assigned to" choices, with counts. */
    assignees,
    assignDonor,
    filters: shownFilters,
    setFilters,
    loadSampleData,
    /** "Try again": asks the back end again from the start. */
    retry: openBoard,
    loadFiles,
    /** An export waiting for "which column is which?". */
    columnAsk,
    saveColumns,
    dismissColumns,
    chooseColumnsAgain,
    updateSettings,
    resetFormula,
    logContact,
    moveCard,
    undoActivity,
    editNotes,
    loadDetail,
    /** The new gifts since the last import, in one sentence (back end only; null for the sample). */
    newGiftsSummary: engine?.newGiftsSummary ?? null,
    clearActivities,
  };
}

export type Board = ReturnType<typeof useBoard>;
