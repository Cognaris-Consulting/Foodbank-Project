// The three files the Export menu offers. Pure: lists and activities in, file text out.
//
//   1. This week's list            has names   for staff
//   2. Activities for Raiser's Edge has names   staff upload it with their Omatic add-on
//   3. File for Claude             NO names    for staff who want Claude to draft cards or a summary
//
// The first two are CSV files that open directly in Excel.

import type { Activity, CallLists, DonorData, ExportFile, RankedDonor } from "@/types";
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
const RESULT_LABEL = { no_answer: "No answer", left_voicemail: "Left voicemail", spoke: "Spoke" } as const;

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

/** The only columns that may go to Claude. Adding one here is a privacy decision, not a formatting one. */
export const CLAUDE_COLUMNS = [
  "donor_code", "list", "rank", "donor_kind", "situation", "next_step", "priority", "yearly_value_band",
  "chance_of_giving_by_june_pct", "years_given_in_a_row", "connections", "check_status",
] as const;

const SITUATION_LABEL = {
  card_failed: "Monthly card failed",
  lapsed_two_years: "Gave the last two fiscal years, nothing yet this year",
  lapsed_one_year: "Gave last fiscal year only, nothing yet this year",
  first_gift_this_season: "First gift this season",
  gave_this_year: "Gave this fiscal year; could be asked again",
  lapsed_longer: "Gave before, but not in the last two fiscal years",
} as const;

/**
 * The file for Claude. Built only from CLAUDE_COLUMNS: a code, the list, the score, banded amounts and
 * fixed phrases. No names, IDs, addresses, contact details, ZIP codes, exact amounts, dates or free text.
 * As a last check it refuses to build if any donor's name or ID appears in the result.
 */
export function fileForClaude(lists: CallLists, data: DonorData): ExportFile {
  const codes = claudeCodes(lists);
  const row = (list: string, r: RankedDonor) => [
    codes.get(r.constituent_id) ?? "", list, r.rank, r.kind, SITUATION_LABEL[r.situation], r.nextStep, r.priority, amountBand(r.yearlyValue),
    r.chance?.percent ?? "", r.yearsInARow,
    // Connection and momentum notes are fixed phrases with counts. Capacity notes stay out: they describe a person's property.
    r.factors.filter((f) => f.group !== "capacity").map((f) => f.label).join("; "),
    r.checkStatus ? "check status" : "",
  ];
  const rows = [
    ...lists.thankFirst.map((t, i) => [
      codes.get(t.constituent_id) ?? "", "Thank first", i + 1, "", t.thankOnly ? "Thank only: do not ask for money" : "Gift not thanked yet",
      t.nextStep, "", t.in_kind_pounds !== null ? "food drive" : amountBand(t.amount), "", "", "", "",
    ]),
    ...listRows(lists).map(({ list, item }) => row(list, item)),
  ];
  const content = toCsv([...CLAUDE_COLUMNS], rows);

  const lower = content.toLowerCase();
  for (const d of data.donors) {
    const name = d.display_name.trim().toLowerCase();
    if ((name.length >= 3 && lower.includes(name)) || lower.includes(d.constituent_id.toLowerCase())) {
      throw new Error("The file for Claude was not built: a donor name or ID was found in it.");
    }
  }
  return { fileName: `for-claude-${lists.asOf}-no-names.csv`, mimeType: CSV, content, hasNames: false };
}
