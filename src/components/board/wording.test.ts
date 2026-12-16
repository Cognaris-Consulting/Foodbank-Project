// The words for figures that are easy to misread: group rate, expected dollars, the model's band, the list date.
import { describe, expect, test } from "vitest";
import type { Chance } from "@/types";
import {
  NO_GROUP_RATE,
  expectedDollarsText,
  giftDataNote,
  groupRateText,
  inWords,
  isSliderWarning,
  listDateOf,
  modelBandText,
  modelVerdictText,
  savedAsOf,
  todayIso,
  twoSignificant,
  unrecognisedList,
} from "./wording";
import { mergeSettings, SCREEN_DEFAULTS } from "./use-board";

const chance = (extra: Partial<Chance> = {}): Chance => ({ percent: 68, similarCount: 34, basis: "gave last fiscal year", ...extra });

describe("the group rate is always a group rate, with its window and its count", () => {
  test("the back end's words and window", () => {
    expect(groupRateText(chance({ inWords: "about 2 in 3", window: "the following 12 months" }))).toBe(
      "About 2 in 3 donors like this gave in the following 12 months (34 donors)",
    );
  });
  test("a small group carries the range the back end sends", () => {
    expect(groupRateText(chance({ inWords: "about 2 in 3", window: "the following 12 months", lowPercent: 51, highPercent: 81 }))).toBe(
      "About 2 in 3 donors like this gave in the following 12 months (34 donors, so anywhere from 51% to 81%)",
    );
  });
  test("no group: not enough history yet", () => {
    expect(groupRateText(null)).toBe(NO_GROUP_RATE);
    expect(NO_GROUP_RATE).toBe("Not enough history yet");
  });
  test("the browser formula's figure gets words and its own window", () => {
    expect(groupRateText(chance())).toBe("About 2 in 3 donors like this gave by June last year (34 donors)");
  });
  test("never reads as a percentage chance for one donor", () => {
    const text = groupRateText(chance({ inWords: "about 2 in 3", window: "the following 12 months" }));
    expect(text).not.toMatch(/chance/i);
    expect(text).not.toMatch(/68%/);
  });
  test("inWords matches the back end's rule", () => {
    expect(inWords(67)).toBe("about 2 in 3");
    expect(inWords(68)).toBe("about 2 in 3");
    expect(inWords(50)).toBe("about 1 in 2");
    expect(inWords(3)).toBe("fewer than 1 in 20");
    expect(inWords(97)).toBe("nearly all");
    expect(inWords(10)).toBe("about 1 in 10");
  });
});

describe("expected dollars", () => {
  test("two significant figures", () => {
    expect(twoSignificant(1873)).toBe(1900);
    expect(twoSignificant(87)).toBe(87);
    expect(twoSignificant(5)).toBe(5);
    expect(twoSignificant(12_345)).toBe(12_000);
    expect(twoSignificant(0)).toBe(0);
  });
  test("about $1,900, and unknown (never $0) when the back end sends null", () => {
    expect(expectedDollarsText(1873)).toBe("about $1,900");
    expect(expectedDollarsText(null)).toBe("unknown");
    expect(expectedDollarsText(undefined)).toBe("unknown");
  });
});

describe("the model: a band and a verdict, never a percentage", () => {
  test("bands in plain words", () => {
    expect(modelBandText("high").label).toBe("High");
    expect(modelBandText("high").sentence).toMatch(/top tenth/);
    expect(modelBandText("medium").sentence).toMatch(/^Medium:/);
    expect(modelBandText("low").sentence).toMatch(/^Low:/);
    for (const band of ["high", "medium", "low"] as const) expect(modelBandText(band).sentence).not.toMatch(/\d+%\s*chance/);
  });
  test("the verdict from the report, or why there is none", () => {
    expect(modelVerdictText({ available: true, verdict: "tested on 10 dates: better than a simple rule" })).toBe(
      "When it was tested on past dates: tested on 10 dates: better than a simple rule.",
    );
    expect(modelVerdictText({ available: false, why: "There are no dollar gifts in the files." })).toBe("There are no dollar gifts in the files.");
    expect(modelVerdictText(null)).toMatch(/not running/);
  });
});

describe("the list date", () => {
  test("today's date is the computer's local date", () => {
    expect(todayIso(new Date(2026, 11, 16, 23, 30))).toBe("2026-12-16");
    expect(todayIso(new Date(2027, 0, 3, 0, 5))).toBe("2027-01-03");
  });
  test('"today" means today; a fixed date is kept', () => {
    expect(listDateOf("today", "2026-12-16")).toBe("2026-12-16");
    expect(listDateOf("2026-12-01", "2026-12-16")).toBe("2026-12-01");
    expect(listDateOf("nonsense", "2026-12-16")).toBe("2026-12-16");
  });
  test("an older version's fixed date (2026-12-11, or any date it set by itself) is read as today", () => {
    expect(savedAsOf({ asOf: "2026-12-11" })).toEqual({ asOf: "today", asOfSetByHand: false });
    expect(savedAsOf({ asOf: "2026-11-30" })).toEqual({ asOf: "today", asOfSetByHand: false });
    expect(savedAsOf({ asOf: "2026-12-01", asOfSetByHand: true })).toEqual({ asOf: "2026-12-01", asOfSetByHand: true });
    expect(savedAsOf(null)).toEqual({ asOf: "today", asOfSetByHand: false });
  });
  test("the screen starts on today, and old saved settings open on today", () => {
    expect(SCREEN_DEFAULTS.asOf).toBe("today");
    expect(mergeSettings(null).asOf).toBe("today");
    expect(mergeSettings({ asOf: "2026-12-11", quietDays: 45 })).toMatchObject({ asOf: "today", quietDays: 45 });
    expect(mergeSettings({ asOf: "2026-10-01", asOfSetByHand: true }).asOf).toBe("2026-10-01");
  });
  test("gift data as of the newest gift, with a nudge after 14 days", () => {
    expect(giftDataNote("2026-12-08", "2026-12-16")).toEqual({ asOf: "Gift data as of Dec 8, 2026", nudge: null });
    expect(giftDataNote("2026-12-02", "2026-12-16")?.nudge).toBeNull();
    expect(giftDataNote("2026-12-01", "2026-12-16")?.nudge).toMatch(/Dec 1, 2026, 15 days ago\. Load a newer Raiser's Edge export/);
    expect(giftDataNote(null, "2026-12-16")).toBeNull();
  });
});

describe("warnings", () => {
  test("the sliders' score-0 warning is told apart from the others", () => {
    expect(isSliderWarning("With the current sliders, 533 of the 604 donors on the lists score 0, so they are in order of yearly giving only.")).toBe(true);
    expect(isSliderWarning("3 gifts are dated in the future; they were left out.")).toBe(false);
  });
  test("every unrecognised word, by what it is, most common first", () => {
    expect(unrecognisedList({ gift_type: { "Cash Gift": 2, Bequest: 9 }, solicit_code: {} })).toEqual([
      { label: "Gift types", words: [{ word: "Bequest", count: 9 }, { word: "Cash Gift", count: 2 }] },
    ]);
    expect(unrecognisedList(null)).toEqual([]);
  });
});
