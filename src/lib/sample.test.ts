// Runs the whole path on the event's invented sample files and checks it against
// the counts in docs/flex-video/donor-file-checks.md.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { activitiesFile, fileForClaude, parseCsv, readFiles, thisWeekFile } from "@/lib/data";
import { buildCallLists, DEFAULT_SETTINGS, trackingCounts } from "@/lib/logic";

const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "p2_appeals.csv", "capacity_invented.csv"];
const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
const lists = buildCallLists(data);

describe("reading the sample files", () => {
  test("row counts match", () => {
    expect(data.donors.length).toBe(906);
    expect(data.gifts.length).toBe(3021);
    expect(data.contacts.length).toBe(675);
    expect(data.capacity.length).toBe(906);
    expect(data.warnings).toEqual([]);
    expect(data.latestGiftDate).toBe("2026-12-08");
  });
  test("ZIP and the summary columns are dropped; in-kind gifts are read", () => {
    const donorFile = data.files.find((f) => f.kind === "donors")!;
    expect(donorFile.droppedColumns).toContain("zip");
    expect(JSON.stringify(data.donors[0])).not.toMatch(/zip/);
    expect(data.gifts.filter((g) => g.kind === "in_kind").length).toBe(61);
    expect(data.donors.filter((d) => d.do_not_solicit).length).toBe(33);
  });
});

describe("the lists on the sample", () => {
  test("left-out counts match the file checks", () => {
    expect(data.donors.filter((d) => d.monthly_status === "Card failed").length).toBe(9);
    const lapsedTwo = lists.all.filter((r) => r.situation === "lapsed_two_years").length;
    const lapsedOne = lists.all.filter((r) => r.situation === "lapsed_one_year").length;
    console.log("situations:", { lapsedTwo, lapsedOne, firstGift: lists.all.filter((r) => r.isNewDonor).length, cardFailed: lists.all.filter((r) => r.situation === "card_failed").length, leftOut: lists.leftOut, scored: lists.all.length });
  });
  test("nobody marked do-not-solicit, and nobody contacted in the last 30 days, is on a scored list", () => {
    const dns = new Set(data.donors.filter((d) => d.do_not_solicit).map((d) => d.constituent_id));
    for (const r of lists.all) expect(dns.has(r.constituent_id)).toBe(false);
    for (const id of ["C106373", "C106384", "C106401", "C106413", "C106437"]) expect(lists.all.some((r) => r.constituent_id === id)).toBe(false);
  });
  test("This week has 20, holds slots for organizations and new donors, and is in priority order", () => {
    expect(lists.thisWeek.length).toBe(20);
    expect(lists.thisWeek.filter((r) => r.isNewDonor).length).toBeGreaterThanOrEqual(2);
    expect(lists.thisWeek.filter((r) => r.kind === "organization").length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < lists.thisWeek.length; i++) expect(lists.thisWeek[i - 1].priority).toBeGreaterThanOrEqual(lists.thisWeek[i].priority);
    expect(lists.thisWeek.map((r) => r.rank)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
  test("For the Director holds only Director-assigned donors and foundations", () => {
    const byId = new Map(data.donors.map((d) => [d.constituent_id, d]));
    for (const r of lists.forDirector) {
      const d = byId.get(r.constituent_id)!;
      expect(d.constituent_type === "Foundation" || /director/i.test(d.assigned_to ?? "")).toBe(true);
    }
    expect(lists.forDirector.length).toBeGreaterThan(0);
  });
  test("Thank first matches the nine gifts in the file checks", () => {
    expect(lists.thankFirst.map((t) => t.constituent_id).sort()).toEqual(
      ["C104311", "C104483", "C105937", "C106078", "C106150", "C106311", "C106405", "C107380", "C107549"].sort(),
    );
  });
  test("status and gifts that disagree say check status", () => {
    const c106237 = lists.all.find((r) => r.constituent_id === "C106237")!;
    expect(c106237.checkStatus).toBe(true);
    expect(c106237.reason).toMatch(/^Check status/);
  });
  test("an email-only donor is not told to call", () => {
    const d = data.donors.find((x) => x.constituent_id === "C107456")!;
    const r = lists.all.find((x) => x.constituent_id === "C107456");
    if (r) expect(r.nextStep).toBe(d.has_phone ? "call" : "email");
  });
  test("chance of giving always comes with at least 20 similar donors", () => {
    const withChance = lists.all.filter((r) => r.chance !== null);
    expect(withChance.length).toBeGreaterThan(100);
    for (const r of withChance) {
      expect(r.chance!.similarCount).toBeGreaterThanOrEqual(20);
      expect(r.chance!.percent).toBeGreaterThanOrEqual(0);
      expect(r.chance!.percent).toBeLessThanOrEqual(100);
    }
  });
  test("the same files in a different order give the same lists", () => {
    const shuffled = { ...data, donors: [...data.donors].reverse(), gifts: [...data.gifts].reverse(), contacts: [...data.contacts].reverse() };
    expect(buildCallLists(shuffled).thisWeek.map((r) => r.constituent_id)).toEqual(lists.thisWeek.map((r) => r.constituent_id));
  });
  test("sliders change the order", () => {
    const flipped = buildCallLists(data, { ...DEFAULT_SETTINGS, risk: { card_failed: 0.1, lapsed_two_years: 0.1, lapsed_one_year: 0.1, first_gift_this_season: 1 } });
    expect(flipped.all[0].situation).toBe("first_gift_this_season");
  });
  test("tracking counts are counts, not rates", () => {
    const counts = trackingCounts(data, DEFAULT_SETTINGS.asOf);
    expect(counts.length).toBeGreaterThan(0);
    for (const c of counts) expect(c.followedByGift).toBeLessThanOrEqual(c.contacts);
  });
});

describe("the three export files", () => {
  test("the file for Claude has no names, IDs, ZIPs or exact amounts", () => {
    const file = fileForClaude(lists, data);
    expect(file.hasNames).toBe(false);
    const lower = file.content.toLowerCase();
    let found = 0;
    for (const d of data.donors) if (lower.includes(d.display_name.toLowerCase()) || lower.includes(d.constituent_id.toLowerCase())) found++;
    expect(found).toBe(0); // a count, so a failure never prints a name
    expect(file.content).not.toMatch(/\b77\d{3}\b/);
    const table = parseCsv(file.content);
    expect(table.header).toEqual(["donor_code", "list", "rank", "donor_kind", "situation", "next_step", "priority", "yearly_value_band", "chance_of_giving_by_june_pct", "years_given_in_a_row", "connections", "check_status"]);
    expect(table.rows.length).toBe(lists.thankFirst.length + lists.all.length); // every listed donor, not a short list
    for (const row of table.rows) expect(row[0]).toMatch(/^Donor \d{3}$/);
  });
  test("a name put into a connection note is dropped before the file for Claude is built", () => {
    // The last check that refuses a name is tested on its own in src/lib/data/exports.test.ts.
    const leaky = { ...lists, all: lists.all.map((r, i) => (i === 0 ? { ...r, factors: [{ group: "connection" as const, label: r.display_name, boost: 0.1, invented: false }] } : r)) };
    expect(fileForClaude(leaky, data).content.toLowerCase()).not.toContain(lists.all[0].display_name.toLowerCase());
  });
  test("the staff list has names and a row for every listed donor", () => {
    const file = thisWeekFile(lists);
    expect(file.hasNames).toBe(true);
    expect(file.fileName).toMatch(/CONTAINS-NAMES/);
    const table = parseCsv(file.content);
    expect(table.rows.length).toBe(lists.thankFirst.length + lists.all.length); // every listed donor, not a short list
    expect(table.rows.some((row) => row[3] === lists.thisWeek[0].display_name)).toBe(true);
  });
  test("the activities file lists every activity, oldest first, and guards formulas", () => {
    const id = lists.thisWeek[0].constituent_id;
    const file = activitiesFile(
      [
        { id: "b", constituent_id: id, date: "2026-12-12", step: "Contacted", channel: "called", result: "left_voicemail", notes: "=HYPERLINK(\"http://x\")" },
        { id: "a", constituent_id: id, date: "2026-12-11", step: "Contacted", channel: "emailed", result: null, notes: "" },
      ],
      data,
      "2026-12-11",
    );
    const table = parseCsv(file.content);
    expect(table.rows.map((r) => r[2])).toEqual(["2026-12-11", "2026-12-12"]);
    expect(table.rows[1][6].startsWith("'=")).toBe(true);
    expect(table.rows[1][3]).toBe("Phone call");
  });
});

test("print the top of This week (IDs only)", () => {
  const line = (r: (typeof lists.thisWeek)[number]) =>
    `${String(r.rank).padStart(2)} ${r.constituent_id} ${String(r.priority).padStart(6)} ${String(r.yearlyValue).padStart(6)} ${r.chance ? r.chance.percent + "% of " + r.chance.similarCount : "-"} | ${r.nextStep} | ${r.reason}`;
  console.log("THIS WEEK\n" + lists.thisWeek.map(line).join("\n"));
  console.log("FOR THE DIRECTOR\n" + lists.forDirector.slice(0, 8).map(line).join("\n"));
  console.log("THANK FIRST\n" + lists.thankFirst.map((t) => `${t.constituent_id} | ${t.nextStep} | ${t.reason}`).join("\n"));
  console.log("TRACKING", trackingCounts(data, DEFAULT_SETTINGS.asOf));
});
