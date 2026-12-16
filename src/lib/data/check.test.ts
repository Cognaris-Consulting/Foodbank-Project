import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { checkFiles, notLoadedMessage, readFiles } from "@/lib/data";

const file = (name: string) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") });
const donors = file("p2_constituents.csv");
const gifts = file("p2_gifts.csv");
const contacts = file("p2_contact_log.csv");
const capacity = file("capacity_invented.csv");

describe("the file check", () => {
  test("a full set is fine and says what was read", () => {
    const check = checkFiles(readFiles([donors, gifts, contacts, capacity]));
    expect(check.ok).toBe(true);
    expect(check.missingRequired).toEqual([]);
    expect(check.cautions).toEqual([]);
    expect(check.summary).toBe("Donors 906 · Gifts 3,021 · Contact log 675 · Capacity file 906");
  });
  test("the capacity file is optional", () => {
    const check = checkFiles(readFiles([donors, gifts, contacts]));
    expect(check.ok).toBe(true);
    expect(check.cautions).toEqual([]);
    expect(check.summary).toContain("Capacity file not loaded (optional)");
  });
  test("a missing gift file or donor file stops the load", () => {
    const noGifts = checkFiles(readFiles([donors, contacts]));
    expect(noGifts.ok).toBe(false);
    expect(noGifts.missingRequired).toEqual(["Gifts"]);
    expect(noGifts.summary).toContain("Gifts MISSING");
    expect(checkFiles(readFiles([gifts, contacts])).missingRequired).toEqual(["Donors"]);
    expect(checkFiles(readFiles([])).missingRequired).toEqual(["Donors", "Gifts"]);
  });
  // Changed: the tool's own activity log is the contact history, so a missing contact log is not a problem.
  test("a missing contact log loads, with no warning", () => {
    const check = checkFiles(readFiles([donors, gifts]));
    expect(check.ok).toBe(true);
    expect(check.cautions.join(" ")).not.toMatch(/contact log/i);
  });
  test("a file with a needed column missing counts as missing", () => {
    const broken = { name: "gifts.csv", text: gifts.text.replace("gift_date", "when") };
    const check = checkFiles(readFiles([donors, broken, contacts]));
    expect(check.ok).toBe(false);
    expect(check.missingRequired).toEqual(["Gifts"]);
  });
  test("many unreadable rows are called out", () => {
    const lines = gifts.text.split(/\r?\n/);
    const damaged = { name: "gifts.csv", text: [lines[0], ...lines.slice(1, 400).map((l) => l.replace(/,20\d\d-\d\d-\d\d,/, ",not a date,")), ...lines.slice(400)].join("\n") };
    const check = checkFiles(readFiles([donors, damaged, contacts]));
    expect(check.ok).toBe(true);
    expect(check.cautions.join(" ")).toMatch(/rows in the gifts file could not be read/);
  });
  test("files from different exports are called out", () => {
    const fewGifts = { name: "gifts.csv", text: gifts.text.split(/\r?\n/).slice(0, 40).join("\n") };
    expect(checkFiles(readFiles([donors, fewGifts, contacts])).cautions.join(" ")).toMatch(/may be from different exports/);
  });

  test("a missing file is named plainly", () => {
    expect(notLoadedMessage(checkFiles(readFiles([donors, contacts])))).toBe("Not loaded yet: the gifts file is missing. Drop it and the board will load.");
    expect(notLoadedMessage(checkFiles(readFiles([contacts])))).toBe("Not loaded yet: the donors file and the gifts file are missing. Drop them and the board will load.");
  });
});

describe("the file check, for one workbook with a sheet per export (the Raiser's Edge .xls)", () => {
  const sheet = (f: { text: string }, name: string) => ({ name: `Export.xls (${name})`, text: f.text });
  test("all three sheets: the same summary as three files, and it says which workbook", () => {
    const check = checkFiles(readFiles([sheet(donors, "Constituents"), sheet(gifts, "Gifts"), sheet(contacts, "Actions")]));
    expect(check.ok).toBe(true);
    expect(check.workbook).toBe("Export.xls");
    expect(check.summary).toBe("Donors 906 · Gifts 3,021 · Contact log 675 · Capacity file not loaded (optional)");
    expect(check.cautions).toEqual([]);
  });
  test("a missing sheet is called a sheet of that workbook, not a missing file", () => {
    const noGifts = checkFiles(readFiles([sheet(donors, "Constituents"), sheet(contacts, "Actions")]));
    expect(noGifts.ok).toBe(false);
    expect(notLoadedMessage(noGifts)).toBe('Not loaded yet: "Export.xls" has no gifts sheet. Drop the gift export as well and the board will load.');
    expect(noGifts.items.find((i) => i.kind === "gifts")!.note).toBe('"Export.xls" has no gift sheet. Without gifts nobody can be ranked.');
    const noContacts = checkFiles(readFiles([sheet(donors, "Constituents"), sheet(gifts, "Gifts")]));
    expect(noContacts.ok).toBe(true);
    // Changed: a workbook with no contact log sheet is not a problem either.
    expect(noContacts.cautions.join(" ")).not.toMatch(/contact log/i);
  });
  test("unreadable rows name the sheet", () => {
    const lines = gifts.text.split(/\r?\n/);
    const damaged = { text: [lines[0], ...lines.slice(1, 400).map((l) => l.replace(/,20\d\d-\d\d-\d\d,/, ",not a date,")), ...lines.slice(400)].join("\n") };
    const check = checkFiles(readFiles([sheet(donors, "Constituents"), sheet(damaged, "Gifts"), sheet(contacts, "Actions")]));
    expect(check.cautions.join(" ")).toMatch(/rows in the Gifts sheet of "Export.xls" could not be read/);
  });
  test("a workbook plus a separate file is not called one workbook", () => {
    expect(checkFiles(readFiles([sheet(donors, "Constituents"), gifts])).workbook).toBeNull();
  });
});
