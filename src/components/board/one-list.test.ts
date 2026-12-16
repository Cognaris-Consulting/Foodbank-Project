// The call list on the board, run on the invented sample with the browser's own formula (the "Simple ranking").
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { fileForClaude, readFiles } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS, DEFAULT_WEIGHTS, sortDonors } from "@/lib/logic";
import type { Activity, DonorData } from "@/types";
import { buildColumns, buildModel, callList, isDirectors, NO_FILTERS, STEP_CONTACTED, STEP_DONATED, STEP_RESPONDED, STEP_THANKED, waitingCount, highestReturnPatch, presetPatch } from "./pipeline";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "p2_appeals.csv", "capacity_invented.csv"];
const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
const lists = buildCallLists(data);
const everyone = buildCallLists(data, { ...DEFAULT_SETTINGS, quietDays: -1 }).all;

const donorOf = (id: string) => data.donors.find((d) => d.constituent_id === id)!;
const allIds = new Set(lists.all.map((r) => r.constituent_id));
/** Donors who are due a thank-you and are not scored: on the old list only to be thanked. */
const thankOnly = [...new Set(lists.thankFirst.map((t) => t.constituent_id))].filter((id) => !allIds.has(id));
const directorIds = lists.all.map((r) => r.constituent_id).filter((id) => isDirectors(donorOf(id)));

/** The sample with every Donated donor's gifts marked not acknowledged and their thank-you cards removed:
 *  nearly every gift in the sample is acknowledged, so this is how a thank-you still owed is tested. */
const donatedIds = new Set(
  buildColumns(buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] }), NO_FILTERS)
    .find((c) => c.step === STEP_DONATED)!
    .cards.map((c) => c.constituentId),
);
const unthanked: DonorData = {
  ...data,
  gifts: data.gifts.map((g) => (donatedIds.has(g.constituent_id) ? { ...g, acknowledged: false, acknowledged_on: null } : g)),
  contacts: data.contacts.filter((c) => !(donatedIds.has(c.constituent_id) && c.contact_type.toLowerCase() === "thank-you card")),
};

describe("the call list", () => {
  const model = buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] });
  const list = callList(model, lists);
  const ids = list.map((r) => r.constituent_id);

  test("the sample has Director's donors, foundations and thank-you-only donors to leave out", () => {
    expect(directorIds.length).toBeGreaterThan(0);
    expect(lists.all.some((r) => r.constituent_type === "Foundation")).toBe(true);
    expect(thankOnly.length).toBeGreaterThan(0);
  });

  test("is every scored donor who is not the Director's, once each, with no cap of 20", () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(DEFAULT_SETTINGS.listSize);
    const expected = lists.all.filter((r) => !isDirectors(donorOf(r.constituent_id))).map((r) => r.constituent_id);
    expect([...ids].sort()).toEqual([...expected].sort());
  });

  test("has no Director's donor, no foundation and no thank-you-only donor", () => {
    for (const id of directorIds) expect(ids).not.toContain(id);
    expect(list.some((r) => r.constituent_type === "Foundation")).toBe(false);
    for (const id of thankOnly) expect(ids).not.toContain(id);
  });

  test("is sorted by priority, highest first", () => {
    for (let i = 1; i < list.length; i++) expect(list[i].priority).toBeLessThanOrEqual(list[i - 1].priority);
  });
});

describe("the board", () => {
  const model = buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] });
  const columns = buildColumns(model, NO_FILTERS);
  const [first, ...rest] = columns;
  const onBoard = columns.flatMap((c) => c.cards);

  test("To contact is every remaining ranked donor in priority order, ranked 1 to N", () => {
    const inProgress = new Set(rest.flatMap((c) => c.cards.map((card) => card.constituentId)));
    const expected = callList(model, lists).filter((r) => !inProgress.has(r.constituent_id));
    expect(first.cards.map((c) => c.constituentId)).toEqual(expected.map((r) => r.constituent_id));
    expect(first.cards.length).toBeGreaterThan(50);
    expect(first.cards.map((c) => c.rank)).toEqual(first.cards.map((_, i) => i + 1));
    for (let i = 1; i < first.cards.length; i++) expect(first.cards[i].ranked!.priority).toBeLessThanOrEqual(first.cards[i - 1].ranked!.priority);
    expect(new Set(first.cards.map((c) => c.key)).size).toBe(first.cards.length);
  });

  test("no Director's donor, no foundation and no thank-you-only donor is in any column", () => {
    for (const c of onBoard) expect(isDirectors(donorOf(c.constituentId))).toBe(false);
    expect(onBoard.some((c) => c.type === "Foundation")).toBe(false);
    const boardIds = new Set(onBoard.map((c) => c.constituentId));
    for (const id of thankOnly) expect(boardIds.has(id)).toBe(false);
  });

  test("a Director's donor moved by hand still stays off the board", () => {
    const id = directorIds[0];
    const moved = { id: "d1", constituent_id: id, date: DEFAULT_SETTINGS.asOf, step: STEP_CONTACTED, channel: "called" as const, result: "no_answer" as const, notes: "" };
    const withMove = buildColumns(buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [moved] }), NO_FILTERS);
    expect(withMove.flatMap((c) => c.cards).some((c) => c.constituentId === id)).toBe(false);
  });

  test("the count and totals cover every card, not only the 50 drawn", () => {
    const yearly = first.cards.reduce((sum, c) => sum + (c.yearlyValue ?? 0), 0);
    const expectedValue = first.cards.reduce((sum, c) => sum + (c.expectedValue ?? 0), 0);
    expect(first.totals.yearlyValue).toBe(yearly);
    expect(first.totals.expectedValue).toBeCloseTo(expectedValue);
    expect(waitingCount(model).waiting).toBe(first.cards.length);
    expect(waitingCount(model).reached).toBe(rest.reduce((sum, c) => sum + c.cards.length, 0));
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

describe("a move made by hand is a staff touch today", () => {
  const asOf = DEFAULT_SETTINGS.asOf;
  const steps = DEFAULT_SETTINGS.steps;
  const columnsWith = (activities: Activity[], from: DonorData = data) => buildColumns(buildModel({ data: from, lists, everyone, settings: DEFAULT_SETTINGS, activities }), NO_FILTERS);
  const find = (columns: ReturnType<typeof columnsWith>, id: string) => {
    for (const column of columns) {
      const card = column.cards.find((c) => c.constituentId === id);
      if (card) return { step: column.step, card };
    }
    return null;
  };
  const drag = (id: string, step: string, n: number): Activity => ({ id: `m${n}`, constituent_id: id, date: asOf, step, channel: null, result: null, notes: "" });

  test("the reported case: a call logged on a To contact card, then dragged from Responded to Donated, is not overdue", () => {
    const id = columnsWith([])[0].cards[0].constituentId;
    const spoke: Activity = { id: "c1", constituent_id: id, date: asOf, step: STEP_RESPONDED, channel: "called", result: "spoke", notes: "" };
    expect(find(columnsWith([spoke]), id)!.step).toBe(STEP_RESPONDED);
    const after = find(columnsWith([spoke, drag(id, STEP_DONATED, 1)]), id)!;
    expect(after.step).toBe(STEP_DONATED);
    expect(after.card.overdue).toBeNull();
    expect(after.card.lastActivityDate).toBe(asOf);
    expect(after.card.history[0]).toMatchObject({ verb: `Moved to ${STEP_DONATED}`, date: asOf, kind: null, real: false });
  });

  test("every card on the board, dragged to any other column, lands there with no overdue tag and the move in its history", () => {
    const before = columnsWith([]);
    const moving = before.slice(1).flatMap((c) => c.cards.map((card) => ({ id: card.constituentId, from: c.step })));
    expect(moving.length).toBeGreaterThan(0);
    let n = 0;
    for (const { id, from } of moving) {
      for (const to of steps.slice(1)) {
        if (to === from) continue;
        const after = find(columnsWith([drag(id, to, ++n)]), id);
        expect(after, `${id} ${from} -> ${to}`).not.toBeNull();
        expect(after!.step, `${id} ${from} -> ${to}`).toBe(to);
        expect(after!.card.overdue, `${id} ${from} -> ${to}`).toBeNull();
        expect(after!.card.history[0]).toMatchObject({ verb: `Moved to ${to}`, date: asOf });
      }
    }
  });

  test("a Donated card waiting on a thank-you, dragged out and back, counts from the move, not the gift", () => {
    const late = columnsWith([], unthanked).find((c) => c.step === STEP_DONATED)!.cards.find((c) => c.overdue !== null)!;
    const after = find(columnsWith([drag(late.constituentId, STEP_RESPONDED, 1), drag(late.constituentId, STEP_DONATED, 2)], unthanked), late.constituentId)!;
    expect(after.step).toBe(STEP_DONATED);
    expect(after.card.overdue).toBeNull();
    expect(after.card.history[0]).toMatchObject({ verb: `Moved to ${STEP_DONATED}`, date: asOf });
  });

  test("a card the tool put in Donated by itself (a gift in the file) still counts from the gift", () => {
    const donated = columnsWith([], unthanked).find((c) => c.step === STEP_DONATED)!.cards;
    expect(donated.some((c) => c.overdue !== null)).toBe(true);
    for (const c of donated) if (c.overdue) expect(c.overdue.label).toContain("for a thank-you");
  });
});

describe("Donated: no thank-you timer once the gift is thanked", () => {
  const columns = buildColumns(buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] }), NO_FILTERS);
  const find = (id: string) => {
    for (const column of columns) {
      const card = column.cards.find((c) => c.constituentId === id);
      if (card) return { step: column.step, card };
    }
    return null;
  };

  test("C106433: $770 on 2026-11-13, acknowledged 2026-11-24, thank-you card 2026-11-30: no tag, no tint", () => {
    const gift = data.gifts.find((g) => g.constituent_id === "C106433" && g.gift_date === "2026-11-13")!;
    expect(gift).toMatchObject({ amount: 770, acknowledged: true });
    const found = find("C106433");
    expect(found).not.toBeNull();
    expect(found!.card.overdue).toBeNull();
    expect(found!.step).toBe(STEP_DONATED);
  });

  test("a gift not acknowledged and with no thank-you since still shows the timer: the same donor, unthanked", () => {
    const model = buildModel({ data: unthanked, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] });
    const card = buildColumns(model, NO_FILTERS).find((c) => c.step === STEP_DONATED)!.cards.find((c) => c.constituentId === "C106433");
    expect(card).toBeDefined();
    expect(card!.overdue).toMatchObject({ days: 28 });
    expect(card!.overdue!.label).toContain("for a thank-you");
  });

  test("a thank-you logged in the tool on or after the gift also stops the timer", () => {
    const logged: Activity = { id: "e1", constituent_id: "C106433", date: "2026-11-20", step: STEP_DONATED, channel: "emailed", result: null, notes: "" };
    const model = buildModel({ data: unthanked, lists, everyone, settings: DEFAULT_SETTINGS, activities: [logged] });
    const card = buildColumns(model, NO_FILTERS).flatMap((c) => c.cards).find((c) => c.constituentId === "C106433");
    expect(card!.overdue).toBeNull();
  });
});

describe("Highest return per call: To contact ordered by expected dollars", () => {
  const firstColumn = (settings: typeof DEFAULT_SETTINGS) => buildColumns(buildModel({ data, lists, everyone, settings, activities: [] }), NO_FILTERS)[0];
  const off = firstColumn(DEFAULT_SETTINGS);
  const on = firstColumn({ ...DEFAULT_SETTINGS, ...highestReturnPatch() });

  test("orders To contact by expected dollars, highest first, ties broken as sortDonors does, ranked 1..N", () => {
    expect(on.order).toBe("expected_value");
    const cards = on.cards;
    expect(cards.length).toBeGreaterThan(50);
    for (let i = 1; i < cards.length; i++) {
      const [a, b] = [cards[i - 1].ranked!, cards[i].ranked!];
      // Unknown expected dollars (null) go last, never counted as $0.
      expect(b.expectedValue ?? -1).toBeLessThanOrEqual(a.expectedValue ?? -1);
      if (b.expectedValue === a.expectedValue) expect(b.priority).toBeLessThanOrEqual(a.priority);
    }
    expect(cards.map((c) => c.rank)).toEqual(cards.map((_, i) => i + 1));
    expect(cards.every((c) => c.orderedBy === "expected_value")).toBe(true);
    const expected = sortDonors(callList(buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] }), lists), "expected_value");
    expect(cards.map((c) => c.constituentId)).toEqual(expected.map((r) => r.constituent_id));
  });

  test("the order actually changes on the sample", () => {
    expect(on.cards.map((c) => c.constituentId)).not.toEqual(off.cards.map((c) => c.constituentId));
  });

  test("has the same donors as the priority order: nobody added, nobody dropped, Director's donors and foundations still off", () => {
    expect([...on.cards.map((c) => c.constituentId)].sort()).toEqual([...off.cards.map((c) => c.constituentId)].sort());
    const ids = on.cards.map((c) => c.constituentId);
    for (const id of directorIds) expect(ids).not.toContain(id);
    expect(on.cards.some((c) => c.type === "Foundation")).toBe(false);
    for (const id of thankOnly) expect(ids).not.toContain(id);
  });

  test("off, To contact is the priority order as today", () => {
    expect(off.order).toBe("priority");
    expect(off.cards.some((c) => c.orderedBy !== undefined)).toBe(false);
    const model = buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] });
    expect(off.cards.map((c) => c.constituentId)).toEqual(callList(model, lists).map((r) => r.constituent_id));
    for (let i = 1; i < off.cards.length; i++) expect(off.cards[i].ranked!.priority).toBeLessThanOrEqual(off.cards[i - 1].ranked!.priority);
  });

  test("leaves the five weights alone, and picking any preset turns it off", () => {
    const weights = { givingHabit: 65, timing: 15, connection: 20, pastGiving: 75, capacity: 25 };
    const custom = { ...DEFAULT_SETTINGS, weights };
    const turnedOn = { ...custom, ...highestReturnPatch() };
    expect(turnedOn.weights).toEqual(weights);
    expect("weights" in highestReturnPatch()).toBe(false);
    const preset = { ...DEFAULT_WEIGHTS };
    const turnedOff = { ...turnedOn, ...presetPatch(preset) };
    expect(turnedOff.orderBy).toBe("priority");
    expect(turnedOff.weights).toEqual(preset);
    expect(firstColumn(turnedOff).cards.map((c) => c.constituentId)).toEqual(off.cards.map((c) => c.constituentId));
  });
});
