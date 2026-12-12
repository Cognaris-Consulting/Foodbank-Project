// The "Assigned to" filter and assigning a donor in the profile. Run on the invented sample with the browser's
// own formula. Assignments made here are kept on the laptop and must never reach the file for Claude.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { fileForClaude, readFiles } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS, isDirectors } from "@/lib/logic";
import { NOBODY, NO_FILTERS, assigneesOf, buildColumns, buildModel, waitingCount, type BoardModel } from "./pipeline";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "p2_appeals.csv", "capacity_invented.csv"];
const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
const lists = buildCallLists(data);
const everyone = buildCallLists(data, { ...DEFAULT_SETTINGS, quietDays: -1 }).all;
const donor = new Map(data.donors.map((d) => [d.constituent_id, d]));
const MADE_UP = "Maria T.";

const modelWith = (assignments: Record<string, string | null> = {}) => buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [], assignments });
const cardsOf = (model: BoardModel, owner = "all") => buildColumns(model, { ...NO_FILTERS, owner }).flatMap((c) => c.cards);

const plain = modelWith();
const allCards = cardsOf(plain);
const top = buildColumns(plain, NO_FILTERS)[0].cards[0];
const director = data.donors.find((d) => isDirectors(d) && d.constituent_type !== "Foundation")!;

describe("the Assigned to choices", () => {
  test("come from the donors on the board, A to Z, with correct counts", () => {
    const { names: options, nobody } = assigneesOf(plain);
    const expected = new Map<string, number>();
    for (const c of allCards) if (c.owner) expected.set(c.owner, (expected.get(c.owner) ?? 0) + 1);
    expect(options.length).toBeGreaterThan(0);
    expect(options.map((o) => o.name)).toEqual([...expected.keys()].sort((a, b) => a.localeCompare(b)));
    for (const o of options) expect(o.count).toBe(expected.get(o.name));
    expect(nobody).toBe(allCards.filter((c) => !c.owner).length);
    expect(options.reduce((t, o) => t + o.count, 0) + nobody).toBe(allCards.length);
  });

  test("never offer the Director", () => {
    for (const o of assigneesOf(plain).names) expect(o.name.toLowerCase()).not.toContain("director");
  });
});

describe("filtering by assignee", () => {
  const person = assigneesOf(plain).names[0].name;

  test("shows only that person's donors in every column, and the totals follow", () => {
    const columns = buildColumns(plain, { ...NO_FILTERS, owner: person });
    const unfiltered = buildColumns(plain, NO_FILTERS);
    for (const [i, column] of columns.entries()) {
      for (const card of column.cards) expect(card.owner).toBe(person);
      expect(column.cards.length).toBe(unfiltered[i].cards.filter((c) => c.owner === person).length);
      expect(column.totals.yearlyValue).toBe(column.cards.reduce((t, c) => t + (c.yearlyValue ?? 0), 0));
    }
    expect(columns.flatMap((c) => c.cards).length).toBe(assigneesOf(plain).names[0].count);
  });

  test("the header's still-to-contact count follows the filter", () => {
    expect(waitingCount(plain, person).waiting).toBe(buildColumns(plain, { ...NO_FILTERS, owner: person })[0].cards.length);
    expect(waitingCount(plain).waiting).toBe(buildColumns(plain, NO_FILTERS)[0].cards.length);
    expect(waitingCount(plain, person).waiting).toBeLessThan(waitingCount(plain).waiting);
  });

  test("Nobody yet shows the unassigned", () => {
    const cards = cardsOf(plain, NOBODY);
    expect(cards.length).toBe(assigneesOf(plain).nobody);
    for (const card of cards) expect(card.owner).toBeNull();
  });

  test("works together with search", () => {
    const query = allCards.find((c) => c.owner === person)!.name;
    const cards = buildColumns(plain, { ...NO_FILTERS, owner: person, query }).flatMap((c) => c.cards);
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.owner).toBe(person);
    expect(buildColumns(plain, { ...NO_FILTERS, owner: NOBODY, query }).flatMap((c) => c.cards).some((c) => c.name === query && c.owner === person)).toBe(false);
  });
});

describe("assigning in the tool", () => {
  const assigned = modelWith({ [top.constituentId]: MADE_UP });

  test("overrides the export's value, is flagged as set here, and is a choice in the menu", () => {
    const card = cardsOf(assigned).find((c) => c.constituentId === top.constituentId)!;
    expect(card.owner).toBe(MADE_UP);
    expect(card.exportOwner).toBe(donor.get(top.constituentId)!.assigned_to || null);
    expect(card.ownerSetHere).toBe(true);
    expect(assigneesOf(assigned).names).toContainEqual({ name: MADE_UP, count: 1 });
    expect(cardsOf(assigned, MADE_UP).map((c) => c.constituentId)).toEqual([top.constituentId]);
    expect(waitingCount(assigned, MADE_UP).waiting).toBe(1);
  });

  test("survives a rebuild of the board from the same data", () => {
    const saved = JSON.parse(JSON.stringify({ [top.constituentId]: MADE_UP })) as Record<string, string | null>;
    const again = buildModel({ data: readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") }))), lists, everyone, settings: DEFAULT_SETTINGS, activities: [], assignments: saved });
    const card = cardsOf(again).find((c) => c.constituentId === top.constituentId)!;
    expect(card.owner).toBe(MADE_UP);
    expect(card.ownerSetHere).toBe(true);
  });

  test("nobody in the tool takes off the export's assignee; the export's own value is not flagged", () => {
    const withOwner = allCards.find((c) => c.owner)!;
    const cleared = cardsOf(modelWith({ [withOwner.constituentId]: null })).find((c) => c.constituentId === withOwner.constituentId)!;
    expect(cleared.owner).toBeNull();
    expect(cleared.ownerSetHere).toBe(true);
    const same = cardsOf(modelWith({ [withOwner.constituentId]: withOwner.owner })).find((c) => c.constituentId === withOwner.constituentId)!;
    expect(same.ownerSetHere).toBe(false);
  });

  test("a Director's donor never appears, whatever the filter or assignment", () => {
    const model = modelWith({ [director.constituent_id]: MADE_UP });
    for (const owner of ["all", NOBODY, MADE_UP, ...assigneesOf(model).names.map((a) => a.name)]) {
      expect(cardsOf(model, owner).some((c) => c.constituentId === director.constituent_id)).toBe(false);
    }
    expect(assigneesOf(model).names.some((a) => a.name === MADE_UP)).toBe(false);
  });
});

describe("the card on the board", () => {
  test("an assigned donor's card carries the assignee; an unassigned one does not", () => {
    const withOwner = allCards.find((c) => c.owner)!;
    expect(withOwner.owner).toBe(donor.get(withOwner.constituentId)!.assigned_to);
    expect(allCards.find((c) => !c.owner)!.owner).toBeNull();
    const card = readFileSync("src/components/board/donor-card.tsx", "utf8");
    expect(card).toMatch(/\{card\.owner && \([\s\S]*?<Tag tone="done" icon=\{UserRound\}/);
    expect(card.split("\n").find((line) => line.includes("aria-label={`${card.name}"))).toContain("Assigned to ${card.owner}. ");
  });
});

describe("privacy", () => {
  test("the file for Claude holds no assignee name set in the tool", () => {
    const model = modelWith({ [top.constituentId]: MADE_UP });
    const file = fileForClaude(model.source.lists, model.source.data);
    expect(file.content).not.toContain(MADE_UP);
    expect(file.content.toLowerCase()).not.toContain("maria");
  });
});
