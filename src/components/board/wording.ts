// The words the board uses for figures that are easy to misread: the group rate, expected dollars, the model's
// band and the list date. Pure: no clock (today is passed in) and no storage, so each rule is tested.

import type { Chance, IsoDate, ModelBand, ModelReport, Settings } from "@/types";
import { dollars } from "@/lib/logic";
import { daysBetween } from "@/lib/logic/dates";

// ------------------------------------------------------------------ dates

/** Today's date on this computer, as YYYY-MM-DD (local time, not UTC). */
export function todayIso(now: Date = new Date()): IsoDate {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The date the list is for: "today" (or anything unreadable) is today's date. */
export function listDateOf(asOf: Settings["asOf"] | undefined, today: IsoDate): IsoDate {
  return typeof asOf === "string" && ISO.test(asOf) ? asOf : today;
}

/**
 * The list date as saved. An older version of the tool fixed the date by itself (2026-12-11, or the newest
 * gift in the files), and never meant it as a choice: any fixed date saved without `asOfSetByHand` is read as
 * "today". A date staff picked in Settings is kept.
 */
export function savedAsOf(saved: Partial<Settings> | null | undefined): Pick<Settings, "asOf" | "asOfSetByHand"> {
  const asOf = saved?.asOf;
  if (typeof asOf === "string" && ISO.test(asOf) && saved?.asOfSetByHand === true) return { asOf, asOfSetByHand: true };
  return { asOf: "today", asOfSetByHand: false };
}

/** How many days old the newest gift is. A newer export is worth loading after this many. */
export const OLD_EXPORT_DAYS = 14;

/** "Gift data as of Dec 8, 2026", and a nudge when the newest gift is more than two weeks old. */
export function giftDataNote(latestGiftDate: IsoDate | null | undefined, today: IsoDate): { asOf: string; nudge: string | null } | null {
  if (!latestGiftDate) return null;
  const days = daysBetween(latestGiftDate, today);
  return {
    asOf: `Gift data as of ${shortDay(latestGiftDate)}`,
    nudge:
      days > OLD_EXPORT_DAYS
        ? `The newest gift in this export is from ${shortDay(latestGiftDate)}, ${days} days ago. Load a newer Raiser's Edge export so gifts since then are counted.`
        : null,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 8, 2026". */
export function shortDay(date: IsoDate): string {
  return `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ""} ${Number(date.slice(8, 10))}, ${date.slice(0, 4)}`;
}

// ------------------------------------------------------------ group rate

const FRACTIONS: [number, number][] = [
  [1, 10], [1, 5], [1, 4], [1, 3], [2, 5], [1, 2], [3, 5], [2, 3], [3, 4], [4, 5], [9, 10],
];

/** "about 2 in 3" for 67%. The same rule the back end uses, for the browser's own figures. */
export function inWords(percent: number): string {
  if (percent < 5) return "fewer than 1 in 20";
  if (percent > 95) return "nearly all";
  let best = FRACTIONS[0];
  for (const f of FRACTIONS) {
    const off = Math.abs((100 * f[0]) / f[1] - percent);
    const bestOff = Math.abs((100 * best[0]) / best[1] - percent);
    if (off < bestOff || (off === bestOff && f[1] < best[1])) best = f;
  }
  return `about ${best[0]} in ${best[1]}`;
}

/** Said when there is no group to count from. */
export const NO_GROUP_RATE = "Not enough history yet";

/**
 * The counted figure, always as a group rate with its window and its count:
 * "About 2 in 3 donors like this gave in the following 12 months (34 donors)". With a small group the back end
 * sends a range, which is added: "(34 donors, so anywhere from 51% to 81%)". Never "68% chance".
 */
export function groupRateText(chance: Chance | null | undefined): string {
  if (!chance) return NO_GROUP_RATE;
  const words = chance.inWords ?? inWords(chance.percent);
  const when = chance.window ? (chance.window.startsWith("the ") ? `in ${chance.window}` : chance.window) : "by June last year";
  const count = `${chance.similarCount.toLocaleString("en-US")} donor${chance.similarCount === 1 ? "" : "s"}`;
  const range =
    typeof chance.lowPercent === "number" && typeof chance.highPercent === "number" ? `, so anywhere from ${chance.lowPercent}% to ${chance.highPercent}%` : "";
  return `${words[0].toUpperCase()}${words.slice(1)} donors like this gave ${when} (${count}${range})`;
}

// --------------------------------------------------------- expected dollars

/** Rounds to two significant figures: 1,873 is 1,900; 87 stays 87. */
export function twoSignificant(amount: number): number {
  if (!Number.isFinite(amount) || amount === 0) return 0;
  const digits = Math.floor(Math.log10(Math.abs(amount)));
  const step = Math.pow(10, Math.max(0, digits - 1));
  return Math.round(amount / step) * step;
}

/** "about $1,900", or "unknown" when the back end could not work it out. Never "$0" for unknown. */
export function expectedDollarsText(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "unknown";
  return `about ${dollars(twoSignificant(amount))}`;
}

// --------------------------------------------------------------- the model

const BAND_TEXT: Record<ModelBand, { label: string; meaning: string }> = {
  high: { label: "High", meaning: "among the top tenth of donors the model thinks most likely to give in the next 60 days" },
  medium: { label: "Medium", meaning: "in the next 30% of donors, below the top tenth" },
  low: { label: "Low", meaning: "in the rest, below the top 40%" },
};

/** "High: among the top tenth of donors ...". A band is a rank, never a percentage. */
export function modelBandText(band: ModelBand): { label: string; sentence: string } {
  const text = BAND_TEXT[band] ?? BAND_TEXT.low;
  return { label: text.label, sentence: `${text.label}: ${text.meaning}.` };
}

/** How the model did when tested, in plain words, or why there is no model. */
export function modelVerdictText(report: ModelReport | null | undefined): string {
  if (!report) return "The prediction model is not running.";
  if (!report.available) return report.why ?? "There is not enough gift history to build the prediction model yet.";
  const verdict = report.verdict ?? report.backTestWhy;
  return verdict ? `When it was tested on past dates: ${verdict}.` : "It has not been tested on past dates yet.";
}

// -------------------------------------------------------------- warnings

/** The back end's warning that more than half the donors score 0 under the current sliders. Shown beside the sliders. */
export const isSliderWarning = (warning: string) => /^With the current sliders, .* score 0/.test(warning);

const UNRECOGNISED_LABEL: Record<string, string> = {
  gift_type: "Gift types",
  payment_method: "Payment methods",
  contact_type: "Contact types",
  constituent_type: "Donor types",
  solicit_code: "Solicit codes",
};

/** Every word the reader did not know, grouped by what it is, most common first. */
export function unrecognisedList(unrecognised: Record<string, Record<string, number>> | null | undefined): { label: string; words: { word: string; count: number }[] }[] {
  return Object.entries(unrecognised ?? {})
    .map(([kind, counts]) => ({
      label: UNRECOGNISED_LABEL[kind] ?? kind.replace(/_/g, " "),
      words: Object.entries(counts)
        .map(([word, count]) => ({ word, count }))
        .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)),
    }))
    .filter((group) => group.words.length > 0);
}
