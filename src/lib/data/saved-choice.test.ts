// Which saved copy the page shows when it opens: this browser's, or the one on this computer's disk.
import { describe, expect, it } from "vitest";
import { chooseSaved, rerankAfterLoad, sameSaved, saveFailed, savedOrNull, whatToOpen, type EngineState } from "./engine";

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

  it("keeps the browser's copy when both exist and the page is run from source, and sends it to the disk when they differ", () => {
    expect(chooseSaved(browser, disk, false)).toEqual({ value: browser, from: "browser", seedDisk: true });
    expect(chooseSaved(browser, { quietDays: 30 }, false)).toEqual({ value: browser, from: "browser", seedDisk: false });
  });

  it("never overwrites a disk copy from the browser in the installed app", () => {
    expect(chooseSaved(browser, disk, true).seedDisk).toBe(false);
    expect(chooseSaved(browser, {}, true, true).seedDisk).toBe(false);
  });

  it("keeps a log, labels or assignments that were emptied on purpose, over an older browser copy", () => {
    const old = [{ id: "a1" }];
    for (const diskWins of [true, false]) {
      expect(chooseSaved(old, [], diskWins, true)).toEqual({ value: [], from: "disk", seedDisk: false });
      expect(chooseSaved({ all: ["Board"], byDonor: { C1: ["Board"] } }, { all: [], byDonor: {} }, diskWins, true)).toEqual({
        value: { all: [], byDonor: {} },
        from: "disk",
        seedDisk: false,
      });
      expect(chooseSaved({ C1: "Dana" }, {}, diskWins, true).from).toBe("disk");
      // Never saved: the browser's copy is sent to the disk once, as before.
      expect(chooseSaved(old, [], diskWins, false)).toEqual({ value: old, from: "browser", seedDisk: true });
    }
  });
});

describe("sameSaved", () => {
  it("ignores the order of keys but not of list entries", () => {
    expect(sameSaved({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 })).toBe(true);
    expect(sameSaved([1, 2], [2, 1])).toBe(false);
    expect(sameSaved({ a: 1 }, { a: 2 })).toBe(false);
  });
});

describe("saveFailed", () => {
  it("counts every failure in the installed app, and only a refusal when run from source", () => {
    expect(saveFailed("saved", true)).toBe(false);
    expect(saveFailed("refused", true)).toBe(true);
    expect(saveFailed("off", true)).toBe(true);
    expect(saveFailed("refused", false)).toBe(true);
    expect(saveFailed("off", false)).toBe(false); // the browser keeps its own copy until the back end is back
  });
});

describe("whatToOpen", () => {
  const base: EngineState = { loaded: false, source: null, data: null, result: null, activities: [], labels: { all: [], byDonor: {} } };
  it("waits while the files loaded last are still being read back, instead of opening the sample", () => {
    expect(whatToOpen({ ...base, restoring: true })).toBe("wait");
  });
  it("opens the sample when nothing was loaded or the back end is off", () => {
    expect(whatToOpen(null)).toBe("sample");
    expect(whatToOpen(base)).toBe("sample");
    expect(whatToOpen({ ...base, restoring: false })).toBe("sample");
  });
  it("shows the files loaded last", () => {
    const loaded = { ...base, loaded: true, source: "files" as const, data: {} as EngineState["data"], result: {} as EngineState["result"] };
    expect(whatToOpen(loaded)).toBe("files");
    expect(whatToOpen({ ...loaded, source: "sample" })).toBe("sample");
  });
});

describe("rerankAfterLoad", () => {
  it("ranks again when a slider moved while the files were being scored", () => {
    expect(rerankAfterLoad('{"listSize":10}', '{"listSize":12}')).toBe(true);
    expect(rerankAfterLoad('{"listSize":10}', '{"listSize":10}')).toBe(false);
    expect(rerankAfterLoad(null, '{"listSize":10}')).toBe(false);
  });
});
