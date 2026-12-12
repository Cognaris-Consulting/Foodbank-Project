import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseCsv, readFiles, thisWeekFile } from "@/lib/data";
import { buildCallLists, SORT_OPTIONS, sortDonors } from "@/lib/logic";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "p2_appeals.csv", "capacity_invented.csv"];
const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
const lists = buildCallLists(data);

describe("sort views", () => {
  test("every view holds the same donors, ranked 1 to n, and Best overall is the formula's own order", () => {
    const ids = lists.all.map((r) => r.constituent_id).sort();
    for (const option of SORT_OPTIONS) {
      const sorted = sortDonors(lists.all, option.key);
      expect(sorted.map((r) => r.constituent_id).sort()).toEqual(ids);
      expect(sorted.map((r) => r.rank)).toEqual(lists.all.map((_, i) => i + 1));
    }
    expect(sortDonors(lists.all, "priority").map((r) => r.constituent_id)).toEqual(lists.all.map((r) => r.constituent_id));
  });
  test("a donor with no value for a view sorts last, not first", () => {
    const byChance = sortDonors(lists.all, "chance");
    const firstMissing = byChance.findIndex((r) => r.chance === null);
    expect(firstMissing).toBeGreaterThan(0);
    expect(byChance.slice(firstMissing).every((r) => r.chance === null)).toBe(true);
  });
});

test("an open pledge is noted when no gift has come since", () => {
  const pledged = lists.all.filter((r) => r.factors.some((f) => f.label.includes("will give at year end")));
  expect(pledged.length).toBeGreaterThan(0);
  for (const r of pledged) expect(r.reason).toMatch(/will give at year end; no gift since/);
});

test("the staff list ends with blank columns for the person's decision", () => {
  const table = parseCsv(thisWeekFile(lists).content);
  expect(table.header.slice(-5)).toEqual(["decision", "decided_by", "contacted_on", "outcome", "notes"]);
  for (const row of table.rows) expect(row.slice(-5)).toEqual(["", "", "", "", ""]);
});

// The browser's logic and the Python engine must give the same lists. This file is what the
// Python tests compare against (engine/tests/test_parity.py). If the logic changes on purpose,
// refresh it with:  UPDATE_PARITY=1 npm test   and run the Python tests.
test("the lists match the file the Python engine is checked against", () => {
  const pick = (r: (typeof lists.all)[number]) => ({
    id: r.constituent_id, rank: r.rank, priority: r.priority, yearlyValue: r.yearlyValue, size: r.sizeAmongSimilar,
    situation: r.situation, capacityBoost: Number(r.capacityBoost.toFixed(4)), connectionBoost: Number(r.connectionBoost.toFixed(4)),
    chance: r.chance ? [r.chance.percent, r.chance.similarCount, r.chance.basis] : null, expectedValue: r.expectedValue,
    reason: r.reason, nextStep: r.nextStep, checkStatus: r.checkStatus,
    ask: r.suggestedAsk ? [r.suggestedAsk.low, r.suggestedAsk.high, r.suggestedAsk.basis] : null, yearsInARow: r.yearsInARow,
  });
  const snapshot = {
    asOf: lists.asOf,
    leftOut: lists.leftOut,
    thankFirst: lists.thankFirst.map((t) => [t.constituent_id, t.gift_id, t.daysWaiting, t.reason, t.nextStep]),
    thisWeek: lists.thisWeek.map((r) => r.constituent_id),
    forDirector: lists.forDirector.map((r) => r.constituent_id),
    all: lists.all.map(pick),
  };
  const path = "engine/tests/fixtures/lists_from_typescript.json";
  const text = JSON.stringify(snapshot, null, 1) + "\n";
  if (process.env.UPDATE_PARITY === "1" || !existsSync(path)) writeFileSync(path, text);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(snapshot);
});
