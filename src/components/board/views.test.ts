// The board is one list (team lead's decisions 2 and 3): no list switch, no label filter, and the Director's
// donors, foundations and thank-you-only donors are not on it. The load and save buttons stay at the top.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readFiles } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS, isDirectors } from "@/lib/logic";
import { NO_FILTERS, buildColumns, buildModel, callList } from "./pipeline";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "capacity_invented.csv"];
const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
const lists = buildCallLists(data);
const everyone = buildCallLists(data, { ...DEFAULT_SETTINGS, quietDays: -1 }).all;
const model = buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] });
const donor = new Map(data.donors.map((d) => [d.constituent_id, d]));
const board = readFileSync("src/components/board/donor-board.tsx", "utf8");

describe("one list on the board", () => {
  test("the board is built from the one call list only: buildColumns takes no list choice", () => {
    expect(buildColumns.length).toBe(2);
    const first = buildColumns(model, NO_FILTERS)[0].cards.map((c) => c.constituentId);
    const inList = new Set(callList(model, lists).map((r) => r.constituent_id));
    for (const id of first) expect(inList.has(id)).toBe(true);
  });

  test("no Director's donor is anywhere on the board", () => {
    const ids = buildColumns(model, NO_FILTERS).flatMap((c) => c.cards.map((card) => card.constituentId));
    expect(lists.forDirector.length).toBeGreaterThan(0);
    for (const id of ids) expect(isDirectors(donor.get(id)!)).toBe(false);
  });

  test("the toolbar has no list switch and no label filter; Last contacted and Assigned to are its only menus", () => {
    const menus = [...board.matchAll(/<FilterMenu[^>]*label="([^"]+)"/g)].map((m) => m[1]);
    expect(menus).toEqual(["Last contacted", "Assigned to"]);
    expect(board).not.toMatch(/setView|otherLists|For the Director|Gave this year/);
  });

  test("the load and save buttons are at the top", () => {
    const header = board.slice(board.indexOf("<header"), board.indexOf("</header>"));
    expect(header).toContain("<LoadFilesButton");
    expect(header).toContain("saveThisWeeksList(");
  });
});
