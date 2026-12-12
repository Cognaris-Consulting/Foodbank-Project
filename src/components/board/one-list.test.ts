// The one list on the board, run on the invented sample with the browser's own formula (the "Simple ranking").
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { fileForClaude, readFiles } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS } from "@/lib/logic";
import { buildColumns, buildModel, isDirectors, NO_FILTERS, oneList, STEP_DONATED, STEP_THANKED } from "./pipeline";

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

describe("Donated: big gifts at the top for a thank-you call", () => {
  const donatedOf = (bigGiftAmount?: number) => {
    const settings = { ...DEFAULT_SETTINGS, bigGiftAmount };
    const model = buildModel({ data, lists, everyone, settings, activities: [] });
    return buildColumns(model, NO_FILTERS).find((c) => c.step === STEP_DONATED)!;
  };

  test("the sample has donors in Donated", () => {
    expect(donatedOf().cards.length).toBeGreaterThan(0);
  });

  test("gifts at or above the threshold come first, largest first, tagged; the rest keep their order", () => {
    const all = donatedOf(Number.POSITIVE_INFINITY).cards;
    expect(all.every((c) => !c.bigGift)).toBe(true);
    const amounts = [...new Set(all.map((c) => c.givenSinceContact))].sort((a, b) => a - b);
    // A threshold that tags some cards and not others, whatever the sample holds.
    const min = amounts[Math.floor(amounts.length / 2)];
    const cards = donatedOf(min).cards;
    const big = cards.filter((c) => c.bigGift);
    expect(big.length).toBeGreaterThan(0);
    expect(big.length).toBeLessThan(cards.length);
    expect(cards.slice(0, big.length).every((c) => c.bigGift)).toBe(true);
    for (const c of cards) expect(c.bigGift).toBe(c.givenSinceContact >= min);
    for (let i = 1; i < big.length; i++) expect(big[i].givenSinceContact).toBeLessThanOrEqual(big[i - 1].givenSinceContact);
    // Everyone else follows in the order they had without the threshold.
    const rest = cards.slice(big.length).map((c) => c.key);
    expect(rest).toEqual(all.map((c) => c.key).filter((key) => rest.includes(key)));
  });

  test("the default threshold is $1,000, and Thanked is never tagged", () => {
    expect(DEFAULT_SETTINGS.bigGiftAmount).toBe(1000);
    for (const c of donatedOf().cards) expect(c.bigGift).toBe(c.givenSinceContact >= 1000);
    const model = buildModel({ data, lists, everyone, settings: { ...DEFAULT_SETTINGS, bigGiftAmount: 0 }, activities: [] });
    for (const c of buildColumns(model, NO_FILTERS).find((col) => col.step === STEP_THANKED)!.cards) expect(c.bigGift).toBe(false);
  });

  test("a gift of exactly the threshold is tagged; a dollar less is not", () => {
    const top = donatedOf(0).cards[0];
    expect(donatedOf(top.givenSinceContact).cards.find((c) => c.key === top.key)!.bigGift).toBe(true);
    expect(donatedOf(top.givenSinceContact + 1).cards.find((c) => c.key === top.key)!.bigGift).toBe(false);
  });

  test("a tagged card marked thanked moves to Thanked and loses the tag", () => {
    const top = donatedOf(0).cards[0];
    expect(top.bigGift).toBe(true);
    const thanked = { id: "t1", constituent_id: top.constituentId, date: DEFAULT_SETTINGS.asOf, step: STEP_THANKED, channel: "called" as const, result: "spoke" as const, notes: "" };
    const model = buildModel({ data, lists, everyone, settings: { ...DEFAULT_SETTINGS, bigGiftAmount: 0 }, activities: [thanked] });
    const columns = buildColumns(model, NO_FILTERS);
    expect(columns.find((c) => c.step === STEP_DONATED)!.cards.some((c) => c.key === top.key)).toBe(false);
    const card = columns.find((c) => c.step === STEP_THANKED)!.cards.find((c) => c.key === top.key);
    expect(card).toBeDefined();
    expect(card!.bigGift).toBe(false);
  });
});

describe("a donor with two gifts waiting for a thank-you", () => {
  const one = buildColumns(buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] }), NO_FILTERS)[0];
  // A donor whose thank-you card is in the first column, given a second, smaller gift waiting.
  const at = lists.thankFirst.findIndex((x) => one.cards.some((c) => c.constituentId === x.constituent_id));
  const t = lists.thankFirst[at];
  const second = { ...t, gift_id: `${t.gift_id}-2`, amount: 250, daysWaiting: t.daysWaiting - 1 };
  const twoGifts = { ...lists, thankFirst: [...lists.thankFirst.slice(0, at + 1), second, ...lists.thankFirst.slice(at + 1)] };
  const model = buildModel({ data, lists: twoGifts, everyone, settings: DEFAULT_SETTINGS, activities: [] });
  const first = buildColumns(model, NO_FILTERS)[0];

  test("is one card showing the longest-waiting gift, marked 2 gifts waiting", () => {
    const cards = first.cards.filter((c) => c.constituentId === t.constituent_id);
    expect(cards.length).toBe(1);
    expect(cards[0].thank?.gift_id).toBe(t.gift_id);
    expect(cards[0].giftsWaiting).toBe(2);
    expect(cards[0].waitingTotal).toBe(t.amount + 250);
  });

  test("the footer counts both gifts", () => {
    expect(first.totals.giftsToThank).toBe(one.totals.giftsToThank + 250);
    const expected = twoGifts.thankFirst.filter((x) => first.cards.some((c) => c.constituentId === x.constituent_id)).reduce((sum, x) => sum + x.amount, 0);
    expect(first.totals.giftsToThank).toBe(expected);
  });
});
