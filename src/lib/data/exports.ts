// The three files the Export menu offers. Pure: lists and activities in, file text out.
//
//   1. This week's list            has names   for staff
//   2. Activities for Raiser's Edge has names   staff upload it with their Omatic add-on
//   3. File for Claude             NO names    for staff who want Claude to draft cards or a summary
//
// The first two are CSV files that open directly in Excel.

import type { Activity, CallLists, DonorData, ExportFile, RankedDonor } from "@/types";
import vocabularyFile from "../../../backend/data/claude_vocabulary.json";
import { toCsv } from "./csv";

const CSV = "text/csv;charset=utf-8";

/** Dollar amounts go to Claude as bands, never exact. */
export function amountBand(amount: number): string {
  if (amount <= 0) return "none";
  if (amount < 100) return "under $100";
  if (amount < 250) return "$100 to $249";
  if (amount < 500) return "$250 to $499";
  if (amount < 1000) return "$500 to $999";
  if (amount < 5000) return "$1,000 to $4,999";
  if (amount < 10000) return "$5,000 to $9,999";
  return "$10,000 or more";
}

/**
 * The code that stands in for a donor in the file for Claude: "Donor 001", "Donor 002"...
 * It is the donor's place in this export, so it says nothing about who they are.
 * The staff list carries the same code, so staff can match Claude's drafts back to a donor.
 */
export function claudeCodes(lists: CallLists): Map<string, string> {
  const codes = new Map<string, string>();
  const ids = [...lists.thankFirst.map((t) => t.constituent_id), ...lists.all.map((r) => r.constituent_id)];
  for (const id of ids) if (!codes.has(id)) codes.set(id, `Donor ${String(codes.size + 1).padStart(3, "0")}`);
  return codes;
}

/**
 * Every donor on the board, not a short list: the whole To contact column in its order, then the Director's
 * donors, then donors who gave this year. Ranks run 1, 2, 3... within each list, as on screen.
 */
const listRows = (lists: CallLists): { list: string; item: RankedDonor }[] => {
  const directors = new Set(lists.forDirector.map((r) => r.constituent_id));
  return [
    ...lists.all.filter((r) => !directors.has(r.constituent_id)).map((item, i) => ({ list: "To contact", item: { ...item, rank: i + 1 } })),
    ...lists.forDirector.map((item) => ({ list: "For the Director", item })),
    ...(lists.gaveThisYear ?? []).map((item) => ({ list: "Gave this year", item })),
  ];
};

/** This week's list, with names, for staff. Includes Thank first at the top. */
export function thisWeekFile(lists: CallLists): ExportFile {
  const codes = claudeCodes(lists);
  const header = [
    "list", "rank", "constituent_id", "display_name", "donor_type", "next_step", "reason", "priority", "yearly_value",
    "chance_of_giving_by_june_pct", "similar_donors_last_year", "expected_value", "suggested_ask_low", "suggested_ask_high",
    "suggested_ask_basis", "check_status", "last_gift_date", "last_gift_amount", "last_contact_date", "last_contact_type", "code_in_file_for_claude",
    // Left blank for the person working the list: nothing goes out until someone decides.
    "decision", "decided_by", "contacted_on", "outcome", "notes",
  ];
  const rows = [
    ...lists.thankFirst.map((t, i) => [
      "Thank first", i + 1, t.constituent_id, t.display_name, t.constituent_type, t.nextStep, t.reason, "", "", "", "", "", "", "", "",
      "", t.gift_date, t.amount, "", "", codes.get(t.constituent_id) ?? "", "", "", "", "", "",
    ]),
    ...listRows(lists).map(({ list, item: r }) => [
      list, r.rank, r.constituent_id, r.display_name, r.constituent_type, r.nextStep, r.reason, r.priority, r.yearlyValue,
      r.chance?.percent ?? "", r.chance?.similarCount ?? "", r.expectedValue || "", r.suggestedAsk?.low ?? "", r.suggestedAsk?.high ?? "",
      r.suggestedAsk?.basis ?? "", r.checkStatus ? "check status" : "", r.lastGiftDate ?? "", r.lastGiftAmount ?? "", r.lastContactDate ?? "",
      r.lastContactType ?? "", codes.get(r.constituent_id) ?? "", "", "", "", "", "",
    ]),
  ];
  return { fileName: `donors-to-contact-${lists.asOf}-CONTAINS-NAMES.csv`, mimeType: CSV, content: toCsv(header, rows), hasNames: true };
}

const CHANNEL_LABEL = { called: "Phone call", emailed: "Email", mailed: "Card or letter" } as const;
const RESULT_LABEL = { no_answer: "No answer", left_voicemail: "Left voicemail", spoke: "Spoke", promised: "Said they will give" } as const;

/** Every logged activity, with names, for staff to upload to Raiser's Edge themselves. The tool never writes to Raiser's Edge. */
export function activitiesFile(activities: Activity[], data: DonorData, asOf: string): ExportFile {
  const names = new Map(data.donors.map((d) => [d.constituent_id, d.display_name]));
  const header = ["constituent_id", "display_name", "action_date", "action_type", "action_result", "pipeline_step", "notes"];
  const rows = [...activities]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))
    .map((a) => [
      a.constituent_id, names.get(a.constituent_id) ?? "", a.date, a.channel ? CHANNEL_LABEL[a.channel] : "Moved step",
      a.result ? RESULT_LABEL[a.result] : "", a.step, a.notes,
    ]);
  return { fileName: `activities-for-raisers-edge-${asOf}-CONTAINS-NAMES.csv`, mimeType: CSV, content: toCsv(header, rows), hasNames: true };
}

// ------------------------------------------------------------------------------------------- the file for Claude
//
// The rule: nothing a person typed can reach this file. Every cell goes through claudeCell(), which lets out only
// a number, a code the tool made, or words from claude_vocabulary.json. That file is shared with the back end's
// builder (backend/data/exports.py), so the two cannot drift. Input text is mapped to one of the tool's own
// categories, or dropped; it is never copied. checkClaudeRows() then checks the built rows a second time.

interface Vocabulary {
  lists: string[];
  donorKinds: string[];
  nextSteps: string[];
  situations: string[];
  checkStatus: string[];
  contactTypes: string[];
  contactTypeMap: Record<string, string>;
  bands: string[];
  shapes: Record<"isoDate" | "donorId" | "donorCode", string>;
  placeholders: Record<string, string>;
  dateInText: string;
  connectionTemplates: string[];
  reasonTemplates: string[];
}
export const VOCAB = vocabularyFile as Vocabulary;

/** The only columns that may go to Claude. Adding one here is a privacy decision, not a formatting one. */
export const CLAUDE_COLUMNS = [
  "donor_code", "list", "rank", "donor_kind", "situation", "next_step", "priority", "yearly_value_band",
  "chance_of_giving_by_june_pct", "years_given_in_a_row", "connections", "check_status",
] as const;
type ClaudeColumn = (typeof CLAUDE_COLUMNS)[number];
type CellKind = "code" | "list" | "number" | "donorKind" | "situation" | "nextStep" | "band" | "connections" | "checkStatus" | "contactType";
/** What each column may hold. */
const KIND: Record<ClaudeColumn, CellKind> = {
  donor_code: "code", list: "list", rank: "number", donor_kind: "donorKind", situation: "situation", next_step: "nextStep",
  priority: "number", yearly_value_band: "band", chance_of_giving_by_june_pct: "number", years_given_in_a_row: "number",
  connections: "connections", check_status: "checkStatus",
};

const SITUATION_LABEL = {
  card_failed: "Monthly card failed",
  lapsed_two_years: "Gave the last two fiscal years, nothing yet this year",
  lapsed_one_year: "Gave last fiscal year only, nothing yet this year",
  first_gift_this_season: "First gift this season",
  gave_this_year: "Gave this fiscal year; could be asked again",
  promised: "Said they would give; no gift yet",
  lapsed_longer: "Gave before, but not in the last two fiscal years",
} as const;

const WORD = /[a-z]+(?:['-][a-z]+)*/g;
const words = (text: string): string[] => text.toLowerCase().match(WORD) ?? [];
const squash = (text: string): string => text.split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

/** "Came to {count} events" -> a regex source: the words exactly, each {slot} only digits, dollars, dates or a month. */
function template(text: string): string {
  return text.split(/\{(\w+)\}/).map((part, i) => (i % 2 === 0 ? escapeRe(part) : `(?:${VOCAB.placeholders[part]})`)).join("");
}
const CONNECTION = new RegExp(`^(?:${VOCAB.connectionTemplates.map(template).join("|")})$`);
const DATE_IN_TEXT = new RegExp(template(VOCAB.dateInText), "g");
const SHAPE = {
  isoDate: new RegExp(VOCAB.shapes.isoDate),
  donorId: new RegExp(VOCAB.shapes.donorId),
  donorCode: new RegExp(VOCAB.shapes.donorCode),
};
const FIXED: Partial<Record<CellKind, Set<string>>> = {
  list: new Set(VOCAB.lists), donorKind: new Set(VOCAB.donorKinds), nextStep: new Set(VOCAB.nextSteps),
  situation: new Set(VOCAB.situations), checkStatus: new Set(VOCAB.checkStatus), band: new Set(VOCAB.bands),
};
/** Every word the tool itself can write in a text cell. The last check refuses any other word. */
export const VOCABULARY_WORDS = new Set<string>([
  ...[...VOCAB.connectionTemplates, ...VOCAB.reasonTemplates].flatMap((t) => words(t.replace(/\{\w+\}/g, " "))),
  ...[...VOCAB.lists, ...VOCAB.donorKinds, ...VOCAB.nextSteps, ...VOCAB.situations, ...VOCAB.checkStatus, ...VOCAB.contactTypes, ...VOCAB.bands]
    .flatMap(words),
  ...words(`${VOCAB.placeholders.date} ${VOCAB.placeholders.month}`),
]);

/**
 * The one gate every cell of the file for Claude passes through. Returns the value only if it is the tool's own:
 * a number, a code, a word from the vocabulary, or connection notes that are the tool's own sentences (dates taken out,
 * because this file carries no dates). Typed text is mapped to a category ("other") or dropped, never copied.
 */
export function claudeCell(kind: CellKind, value: unknown): string | number {
  if (kind === "contactType") {
    if (typeof value !== "string" || !value.trim()) return "";
    return VOCAB.contactTypeMap[squash(value)] ?? "other";
  }
  if (kind === "connections") {
    const labels = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
    return labels.map((label) => label.replace(DATE_IN_TEXT, "")).filter((label) => CONNECTION.test(label)).join("; ");
  }
  if (kind === "number") return typeof value === "number" && Number.isFinite(value) ? value : "";
  if (typeof value !== "string" || value === "") return "";
  if (kind === "code") return SHAPE.donorCode.test(value) ? value : "";
  return FIXED[kind]?.has(value) ? value : "";
}

// The tool writes only plain ASCII. Anything else (another script, look-alike letters, other digits) slips past the
// a-z word check below, so it is refused outright.
const NOT_ASCII = /[^\x20-\x7e]/;
const EMAIL = /@/;
const PHONE = new RegExp("(?<!\\d)(?:\\(?\\d{3}\\)?[\\s.\\-]?)?\\d{3}[\\s.\\-]\\d{4}(?!\\d)|(?<!\\d)\\d{10}(?!\\d)");
const ZIP = new RegExp("(?<![\\d,.$])\\d{5}(?:-\\d{4})?(?![\\d,])");
const STREET = new RegExp(
  "\\b\\d{1,6}\\s+(?:[A-Za-z.']+\\s+){0,3}(?:st|street|rd|road|ave|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|" +
    "way|pkwy|parkway|hwy|highway|cir|circle|pl|place|trl|trail|box)\\b\\.?",
  "i",
);

/** Text from the input files that is not the tool's own words: it must never show up in a text cell. */
function inputStrings(data: DonorData): string[] {
  const found = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === "string") {
      const text = squash(value);
      for (const piece of [text, ...text.split(/[^a-z0-9@.'-]+/).filter(Boolean)]) {
        if (piece.length >= 4 && !words(piece).every((w) => VOCABULARY_WORDS.has(w))) found.add(piece);
      }
    } else if (Array.isArray(value)) value.forEach(add);
  };
  for (const row of [...data.donors, ...data.gifts, ...data.contacts]) Object.values(row).forEach(add);
  return [...found].sort((a, b) => b.length - a.length);
}

/** The last check, after every cell has passed claudeCell(). Throws, naming the column, never the value. */
export function checkClaudeRows(header: readonly string[], rows: (string | number)[][], data: DonorData): void {
  const refuse = (column: string, what: string): never => {
    throw new Error(`The file for Claude was not built: the ${column} column held ${what}. Nothing was saved.`);
  };
  const typed = inputStrings(data);
  // Whole words only, so a surname such as "Mont" does not trip on "month".
  const typedRe = typed.length ? new RegExp(`(?<![a-z0-9])(?:${typed.map(escapeRe).join("|")})(?![a-z0-9])`) : null;
  header.forEach((column, i) => {
    const kind = KIND[column as ClaudeColumn];
    if (!kind) refuse(column, "a column the tool does not allow");
    const cells = rows.map((r) => String(r[i] ?? ""));
    for (const cell of cells) {
      if (NOT_ASCII.test(cell)) refuse(column, "a character the tool does not write");
      if (EMAIL.test(cell)) refuse(column, "an email address");
      if (PHONE.test(cell)) refuse(column, "a phone number");
      if (kind === "number" || kind === "code") continue;
      if (ZIP.test(cell)) refuse(column, "a ZIP code");
      if (STREET.test(cell)) refuse(column, "a street address");
      if (!words(cell).every((w) => VOCABULARY_WORDS.has(w))) refuse(column, "text the tool did not write");
    }
    if (kind !== "number" && kind !== "code" && typedRe && typedRe.test(cells.map(squash).join("\n"))) {
      refuse(column, "text the tool did not write");
    }
  });
  const content = rows.flatMap((r) => r.map((c) => squash(String(c)))).join("\n");
  for (const d of data.donors) {
    const name = squash(d.display_name ?? "");
    if ((name.length >= 3 && content.includes(name)) || (d.constituent_id && content.includes(d.constituent_id.toLowerCase()))) {
      throw new Error("The file for Claude was not built: a donor name or ID was found in it. Nothing was saved.");
    }
  }
}

/**
 * The file for Claude. Built only from CLAUDE_COLUMNS: a code, the list, the score, banded amounts and the tool's
 * own phrases. No names, IDs, addresses, contact details, ZIP codes, exact amounts, dates or anything a person typed.
 * Every cell passes claudeCell(); as a last check, checkClaudeRows() refuses to build if anything else got in.
 */
export function fileForClaude(lists: CallLists, data: DonorData): ExportFile {
  const codes = claudeCodes(lists);
  // Capacity notes stay out: they describe a person's property.
  const factors = (r: RankedDonor) => r.factors.filter((f) => f.group !== "capacity").map((f) => f.label);
  const raw: unknown[][] = [
    ...lists.thankFirst.map((t, i) => [
      codes.get(t.constituent_id), "Thank first", i + 1, "", t.thankOnly ? "Thank only: do not ask for money" : "Gift not thanked yet",
      t.nextStep, "", t.in_kind_pounds !== null ? "food drive" : amountBand(t.amount), "", "", [], "",
    ]),
    ...listRows(lists).map(({ list, item: r }) => [
      codes.get(r.constituent_id), list, r.rank, r.kind, SITUATION_LABEL[r.situation], r.nextStep, r.priority, amountBand(r.yearlyValue),
      r.chance?.percent ?? "", r.yearsInARow, factors(r), r.checkStatus ? "check status" : "",
    ]),
  ];
  const rows = raw.map((row) => CLAUDE_COLUMNS.map((column, i) => claudeCell(KIND[column], row[i])));
  checkClaudeRows(CLAUDE_COLUMNS, rows, data);
  return { fileName: `for-claude-${lists.asOf}-no-names.csv`, mimeType: CSV, content: toCsv([...CLAUDE_COLUMNS], rows), hasNames: false };
}
