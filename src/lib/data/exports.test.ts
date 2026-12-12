// The browser's file for Claude: nothing a person typed can reach it.
// Every input file's columns get a canary, one column at a time, and the file must hold no canary, no email,
// no phone number, no ZIP, no street address and no date. All data here is invented.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { buildCallLists } from "@/lib/logic";
import { parseCsv, toCsv } from "./csv";
import { checkClaudeRows, CLAUDE_COLUMNS, claudeCell, fileForClaude } from "./exports";
import { readFiles } from "./read";

const INCORRECT = "docs/flex-video/test-files/incorrect";
const CANARY = "ZZNAME Canary Person; ZZADDR 12 Canary Lane; (936) 555-0177; canary@example.org; ZZNOTE free text 77399";
const MARKERS = ["zzname", "zzaddr", "zznote", "canary", "555-0177", "77399", "free text"];
const EMAIL = /[^\s@"]+@[^\s@"]+/;
const PHONE = /(?<!\d)\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?!\d)/;
const DATE = /\b20\d\d-\d\d-\d\d\b|[A-Z][a-z]{2} \d{1,2}, 20\d\d/;
const APPEALS = "appeal_code,appeal_name,channel,starts,fiscal_year\r\n25HOL-DM,Holiday mail appeal,Direct mail,2025-11-15,FY26\r\n";

type Tables = Record<string, string[][]>;
const tables = (): Tables => {
  const t: Tables = {};
  for (const name of ["donors.csv", "gifts.csv", "contacts.csv"]) {
    const table = parseCsv(readFileSync(`${INCORRECT}/${name}`, "utf8"));
    t[name] = [table.header, ...table.rows];
  }
  const appeals = parseCsv(APPEALS);
  t["appeals.csv"] = [appeals.header, ...appeals.rows];
  return t;
};
const build = (t: Tables) => {
  const data = readFiles(Object.entries(t).map(([name, rows]) => ({ name, text: toCsv(rows[0], rows.slice(1)) })));
  return fileForClaude(buildCallLists(data), data).content;
};
/** What is wrong with a built file, as labels (never the leaked text itself). */
const leaks = (text: string): string[] => {
  const lower = text.toLowerCase();
  const found = MARKERS.filter((m) => lower.includes(m)).map((m) => `marker ${m}`);
  if (EMAIL.test(text)) found.push("email-shaped text");
  if (PHONE.test(text)) found.push("phone-shaped text");
  if (DATE.test(text)) found.push("a date");
  return found;
};

const COLUMNS = Object.entries(tables()).flatMap(([file, rows]) => rows[0].map((column) => [file, column] as const));

describe("a canary in any input column never reaches the browser's file for Claude", () => {
  test.each(COLUMNS)("%s : %s", (file, column) => {
    for (const everyRow of [true, false]) {
      const t = tables();
      const at = t[file][0].indexOf(column);
      t[file].slice(1).forEach((row, i) => {
        if (everyRow || i % 2 === 0) row[at] = CANARY;
      });
      expect(leaks(build(t))).toEqual([]);
    }
  });
});

test("mistake 26: the teammate's set builds, and holds no phone, address or pledge date", () => {
  const text = build(tables());
  expect(text).not.toContain("555-0199");
  expect(text).not.toContain("Example Rd");
  expect(text.toLowerCase()).not.toContain("lark");
  expect(leaks(text)).toEqual([]);
});

test("contact types map to the tool's own words", () => {
  const cases: [unknown, string][] = [["Phone call", "call"], ["Thank-you card", "card"], ["Warehouse tour", "tour"], ["Meeting", "meeting"],
    ["Event conversation", "event"], ["Email", "email"], ["  PHONE CALL ", "call"], ["", ""], [null, ""],
    ["Called Lark at 936-555-0199, 45 Example Rd", "other"], ["Failed-card follow-up", "other"]];
  for (const [typed, expected] of cases) expect(claudeCell("contactType", typed)).toBe(expected);
});

test("typed text put into a ranked donor's fields is dropped, not sent", () => {
  const data = readFiles(["donors.csv", "gifts.csv", "contacts.csv"].map((name) => ({ name, text: readFileSync(`${INCORRECT}/${name}`, "utf8") })));
  const lists = buildCallLists(data);
  const first = lists.thisWeek[0];
  const leaky = {
    ...lists,
    thisWeek: [{
      ...first,
      factors: [...first.factors, { group: "connection" as const, label: "ZZNOTE Lark's cousin, 936-555-0199", boost: 0.1, invented: false }],
      nextStep: "call Lark" as typeof first.nextStep,
    }, ...lists.thisWeek.slice(1)],
  };
  const text = fileForClaude(leaky, data).content;
  expect(text.toLowerCase()).not.toContain("lark");
  expect(leaks(text)).toEqual([]);
});

describe("the last check refuses, naming the column and never the value", () => {
  const data = readFiles(["donors.csv"].map((name) => ({ name, text: readFileSync(`${INCORRECT}/${name}`, "utf8") })));
  test.each([
    ["connections", "Email canary@example.org", "an email address"],
    ["connections", "Ring 936-555-0177", "a phone number"],
    ["connections", "Lives in 77301", "a ZIP code"],
    ["connections", "Lives at 45 Example Rd", "a street address"],
    ["situation", "Gave last year, ask Lark", "text the tool did not write"],
    // Words with no a-z letters used to pass the word check: a name in another script, or look-alike letters.
    ["connections", "\u041b\u0430\u0440\u043a \u0422\u0440\u0430\u0439\u043b\u0441\u0442\u043e\u0443\u043d", "a character the tool does not write"],
    ["situation", "\u738b\u82b3", "a character the tool does not write"],
    ["donor_code", "Donor \u0660\u0660\u0661", "a character the tool does not write"],
  ])("%s: %s", (column, value, what) => {
    const row: (string | number)[] = CLAUDE_COLUMNS.map(() => "");
    row[CLAUDE_COLUMNS.indexOf(column as (typeof CLAUDE_COLUMNS)[number])] = value;
    let message = "";
    try {
      checkClaudeRows(CLAUDE_COLUMNS, [row], data);
    } catch (problem) {
      message = (problem as Error).message;
    }
    expect(message).toContain(column);
    expect(message).toContain(what);
    expect(message).not.toContain(value);
  });
  test("a donor's name is still refused, and the tool's own words pass", () => {
    const row: (string | number)[] = CLAUDE_COLUMNS.map(() => "");
    row[CLAUDE_COLUMNS.indexOf("connections")] = "Toured the warehouse in the last 12 months";
    expect(() => checkClaudeRows(CLAUDE_COLUMNS, [row], data)).not.toThrow();
    row[CLAUDE_COLUMNS.indexOf("connections")] = "Toured the warehouse with Vale";
    expect(() => checkClaudeRows(CLAUDE_COLUMNS, [row], data)).toThrow(/not built/);
  });
});

test("on the sample, every row keeps its situation and its connection notes (dates taken out)", () => {
  const names = ["p2_constituents.csv", "p2_gifts.csv", "p2_contact_log.csv", "p2_appeals.csv", "capacity_invented.csv"];
  const data = readFiles(names.map((name) => ({ name, text: readFileSync(`public/sample/${name}`, "utf8") })));
  const lists = buildCallLists(data);
  const table = parseCsv(fileForClaude(lists, data).content);
  const at = (name: string) => table.header.indexOf(name);
  for (const row of table.rows) expect(row[at("situation")]).not.toBe("");
  const directors = new Set(lists.forDirector.map((r) => r.constituent_id));
  const listed = [...lists.all.filter((r) => !directors.has(r.constituent_id)), ...lists.forDirector, ...(lists.gaveThisYear ?? [])];
  const expected = listed.map((r) => r.factors.filter((f) => f.group !== "capacity")
    .map((f) => f.label.replace(/ on [A-Z][a-z]{2} \d{1,2}, \d{4}/, "")).join("; "));
  expect(table.rows.slice(lists.thankFirst.length).map((r) => r[at("connections")])).toEqual(expected);
  expect(DATE.test(table.rows.map((r) => r.join(",")).join("\n"))).toBe(false);
});
