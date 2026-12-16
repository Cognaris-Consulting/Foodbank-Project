// Which saved copy the page shows when it opens: this browser's, or the one on this computer's disk.
import { describe, expect, it } from "vitest";
import { chooseSaved, savedOrNull } from "./engine";

describe("savedOrNull", () => {
  it("treats nothing, an empty list and an empty object as nothing", () => {
    expect(savedOrNull(null)).toBeNull();
    expect(savedOrNull(undefined)).toBeNull();
    expect(savedOrNull([])).toBeNull();
    expect(savedOrNull({})).toBeNull();
  });

  it("treats labels with no label and no donor as nothing", () => {
    expect(savedOrNull({ all: [], byDonor: {} })).toBeNull();
    expect(savedOrNull({ all: ["Board"], byDonor: {} })).toEqual({ all: ["Board"], byDonor: {} });
  });

  it("keeps a donor assigned to nobody on purpose", () => {
    expect(savedOrNull({ C104201: null })).toEqual({ C104201: null });
  });

  it("keeps settings, including ones set to zero", () => {
    expect(savedOrNull({ quietDays: 0 })).toEqual({ quietDays: 0 });
    expect(savedOrNull({ asOf: "2026-12-01", weights: {} })).toEqual({ asOf: "2026-12-01", weights: {} });
  });
});

describe("chooseSaved", () => {
  const browser: { quietDays?: number } = { quietDays: 30 };
  const disk: { quietDays?: number } = { quietDays: 90 };

  it("has nothing to show when neither place has a copy", () => {
    expect(chooseSaved(null, null, true)).toEqual({ value: null, from: "none", seedDisk: false });
    expect(chooseSaved([], undefined, false)).toEqual({ value: null, from: "none", seedDisk: false });
  });

  it("uses the browser's copy and sends it to the disk when the disk has none", () => {
    for (const diskWins of [true, false]) {
      expect(chooseSaved(browser, null, diskWins)).toEqual({ value: browser, from: "browser", seedDisk: true });
      expect(chooseSaved(browser, {}, diskWins)).toEqual({ value: browser, from: "browser", seedDisk: true });
      // An older back end does not send the settings at all.
      expect(chooseSaved(browser, undefined, diskWins)).toEqual({ value: browser, from: "browser", seedDisk: true });
    }
  });

  it("uses the disk's copy when the browser has none, and sends nothing back", () => {
    for (const diskWins of [true, false]) {
      expect(chooseSaved(null, disk, diskWins)).toEqual({ value: disk, from: "disk", seedDisk: false });
      expect(chooseSaved<{ id: string }[]>([], [{ id: "a1" }], diskWins)).toEqual({ value: [{ id: "a1" }], from: "disk", seedDisk: false });
    }
  });

  it("uses the disk's copy when both exist in the installed app", () => {
    expect(chooseSaved(browser, disk, true)).toEqual({ value: disk, from: "disk", seedDisk: false });
  });

  it("keeps the browser's copy when both exist and the page is run from source", () => {
    expect(chooseSaved(browser, disk, false)).toEqual({ value: browser, from: "browser", seedDisk: false });
  });

  it("never overwrites a disk copy from the browser", () => {
    for (const diskWins of [true, false]) expect(chooseSaved(browser, disk, diskWins).seedDisk).toBe(false);
  });
});
