import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { checkFiles, readFiles } from "@/lib/data";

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
  test("a missing contact log loads, with a plain warning", () => {
    const check = checkFiles(readFiles([donors, gifts]));
    expect(check.ok).toBe(true);
    expect(check.cautions.join(" ")).toMatch(/contact log is missing/);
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
});
