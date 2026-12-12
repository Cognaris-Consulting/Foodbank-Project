// The one list on the board, run on the invented sample with the browser's own formula (the "Simple ranking").
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { fileForClaude, readFiles } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS } from "@/lib/logic";
import { buildColumns, buildModel, isDirectors, NO_FILTERS, oneList } from "./pipeline";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "p2_appeals.csv", "capacity_invented.csv"];
const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
const lists = buildCallLists(data);
const everyone = buildCallLists(data, { ...DEFAULT_SETTINGS, quietDays: -1 }).all;

describe("the one list", () => {
  const entries = oneList(lists);

  test("has every scored donor and every thank-you due, once each, with no cap of 20", () => {
    const ids = entries.map((e) => e.constituentId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(DEFAULT_SETTINGS.listSize);
    for (const r of lists.all) expect(ids).toContain(r.constituent_id);
    for (const t of lists.thankFirst) expect(ids).toContain(t.constituent_id);
    // The Director's donors are in it, ranked with everyone else.
    expect(lists.forDirector.length).toBeGreaterThan(0);
    for (const r of lists.forDirector) expect(ids).toContain(r.constituent_id);
  });

  test("thank-yous come first, then highest priority first", () => {
    const firstAsk = entries.findIndex((e) => e.thank === null);
    expect(entries.slice(0, firstAsk).every((e) => e.thank !== null)).toBe(true);
    expect(entries.slice(firstAsk).every((e) => e.thank === null)).toBe(true);
    const priorities = entries.slice(firstAsk).map((e) => e.ranked!.priority);
    for (let i = 1; i < priorities.length; i++) expect(priorities[i]).toBeLessThanOrEqual(priorities[i - 1]);
  });

  test("a donor both thanked and scored is one entry, with both", () => {
    const thanked = { thankFirst: [lists.thankFirst[0], lists.thankFirst[0]], all: lists.all };
    const both = { thankFirst: [{ ...lists.thankFirst[0], constituent_id: lists.all[5].constituent_id }], all: lists.all };
    expect(oneList(thanked).length).toBe(lists.all.length + 1 - (lists.all.some((r) => r.constituent_id === lists.thankFirst[0].constituent_id) ? 1 : 0));
    const entry = oneList(both)[0];
    expect(entry.thank).not.toBeNull();
    expect(entry.ranked?.constituent_id).toBe(lists.all[5].constituent_id);
    expect(oneList(both).filter((e) => e.constituentId === entry.constituentId).length).toBe(1);
  });
});

describe("the board's first column", () => {
  const model = buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] });
  const [first, ...rest] = buildColumns(model, NO_FILTERS);

  test("shows every donor on the list not already in progress, ranked 1, 2, 3...", () => {
    const inProgress = new Set(rest.flatMap((c) => c.cards.map((card) => card.constituentId)));
    const expected = oneList(lists).filter((e) => !inProgress.has(e.constituentId));
    expect(first.cards.length).toBe(expected.length);
    expect(first.cards.length).toBeGreaterThan(50);
    expect(first.cards.map((c) => c.rank)).toEqual(first.cards.map((_, i) => i + 1));
    expect(new Set(first.cards.map((c) => c.key)).size).toBe(first.cards.length);
  });

  test("the totals count every card, and the tags are set", () => {
    const yearly = first.cards.reduce((sum, c) => sum + (c.yearlyValue ?? 0), 0);
    expect(first.totals.yearlyValue).toBe(yearly);
    expect(first.cards.filter((c) => c.thank !== null).length).toBeGreaterThan(0);
    for (const c of first.cards) expect(c.directors).toBe(isDirectors(data.donors.find((d) => d.constituent_id === c.constituentId)!));
    expect(first.cards.some((c) => c.directors)).toBe(true);
  });

  test("cards carry the invented phone and email from the sample, only when the flag says yes", () => {
    for (const c of [first, ...rest].flatMap((col) => col.cards)) {
      expect(c.phone !== null).toBe(c.hasPhone === true);
      expect(c.email !== null).toBe(c.hasEmail === true);
      if (c.phone) expect(c.phone).toMatch(/^\(\d{3}\) 555-01\d{2}$/);
      if (c.email) expect(c.email).toBe(`donor.${c.constituentId.toLowerCase()}@example.org`);
    }
  });
});

test("the browser's file for Claude holds no phone or email", () => {
  const text = fileForClaude(lists, data).content;
  expect(text).not.toContain("@");
  expect(text).not.toContain("555-01");
});
