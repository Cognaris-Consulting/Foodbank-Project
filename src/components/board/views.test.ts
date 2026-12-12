// The list chooser: the board opens on the one call list, and the Director's list is a choice away.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readFiles } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS, isDirectors } from "@/lib/logic";
import { NO_FILTERS, buildColumns, buildModel } from "./pipeline";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "capacity_invented.csv"];
const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
const lists = buildCallLists(data);
const everyone = buildCallLists(data, { ...DEFAULT_SETTINGS, quietDays: -1 }).all;
const model = buildModel({ data, lists, everyone, settings: DEFAULT_SETTINGS, activities: [] });
const donor = new Map(data.donors.map((d) => [d.constituent_id, d]));
const idsOf = (view?: "all" | "for_director" | "gave_this_year") => buildColumns(model, NO_FILTERS, view).flatMap((c) => c.cards.map((card) => card.constituentId));

describe("the list chooser", () => {
  test("with no choice made, the board is the one call list, exactly as before", () => {
    expect(idsOf()).toEqual(idsOf("all"));
    for (const id of idsOf()) expect(isDirectors(donor.get(id)!)).toBe(false);
  });
  test("For the Director shows only the Director's donors, and all of the list", () => {
    const ids = idsOf("for_director");
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(isDirectors(donor.get(id)!)).toBe(true);
    for (const r of lists.forDirector) expect(ids).toContain(r.constituent_id);
  });
  test("nobody is on both the call list and the Director's list", () => {
    const main = new Set(idsOf("all"));
    expect(idsOf("for_director").filter((id) => main.has(id))).toEqual([]);
  });
  test("a list with nobody on it is simply empty in the first column", () => {
    const columns = buildColumns(model, NO_FILTERS, "gave_this_year");
    expect(columns[0].cards).toEqual([]);
  });
});
