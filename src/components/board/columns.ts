// The rules behind "Which column is which?" (column-dialog.tsx). Pure, so they are tested.
//
// The engine asks about a table when it cannot find the donor ID, the gift date or the gift amount. The person
// picks those from the file's own headings. The other columns the tool uses (the donor's name, solicit codes, phone,
// email, gift ID and so on) are offered too, each with "Not in this file", so odd headings never lose them.
// The answer goes to PUT /column-map as { field: heading }.

import type { ColumnQuestion } from "@/types";

/** A field the person can pick a column for. */
export interface ColumnField {
  field: string;
  label: string;
  required: boolean;
}

/** The optional fields offered beside the missing ones, with their plain names. */
const OPTIONAL: { field: string; label: string }[] = [
  { field: "display_name", label: "Donor name" },
  { field: "gift_type", label: "Gift type" },
  { field: "solicit_codes", label: "Solicit codes or do not solicit" },
  { field: "phone", label: "Phone" },
  { field: "email", label: "Email" },
  { field: "gift_id", label: "Gift ID" },
  { field: "acknowledged", label: "Acknowledged (thanked)" },
  { field: "payment_method", label: "Payment method" },
  { field: "constituent_type", label: "Donor type" },
];

/** Shown under the choices when no solicit codes or do-not-solicit column is chosen. */
export const NO_SOLICIT_CAUTION = "Without this column the tool cannot tell who has asked not to be contacted.";
const REQUIRED_LABEL: Record<string, string> = { constituent_id: "Donor ID", gift_date: "Gift date", amount: "Gift amount" };

/** The value of the "Not in this file" choice. */
export const NOT_IN_FILE = "__not_in_file__";

/** { field: heading } chosen so far. undefined = not chosen. */
export type Choices = Record<string, string | undefined>;

/** The missing fields first (always asked), then the optional ones the back end offers (all of OPTIONAL when it does
 *  not say). The solicit row reads as a do-not-solicit column when that is what the back end recognised. */
export function columnFields(question: ColumnQuestion): ColumnField[] {
  const required = question.missing.map((field) => ({ field, label: question.labels[field] ?? REQUIRED_LABEL[field] ?? field, required: true }));
  const offered = question.optional ? OPTIONAL.filter((o) => question.optional!.includes(o.field)) : OPTIONAL;
  const solicitField = question.guesses.do_not_solicit && !question.guesses.solicit_codes ? "do_not_solicit" : "solicit_codes";
  const optional = offered
    .filter((o) => !question.missing.includes(o.field))
    .map((o) => ({ ...(o.field === "solicit_codes" ? { ...o, field: solicitField } : o), required: false }));
  return [...required, ...optional];
}

/** The caution to show, or null: no solicit codes or do-not-solicit column is chosen. */
export function solicitCaution(choices: Choices): string | null {
  return choices.solicit_codes || choices.do_not_solicit ? null : NO_SOLICIT_CAUTION;
}

/** The file's headings, each with its first few values: "Gift Date: 1/5/2026, 2/2/2026". Blank headings are left out. */
export function columnChoices(question: ColumnQuestion): { heading: string; examples: string }[] {
  const seen = new Set<string>();
  const out: { heading: string; examples: string }[] = [];
  question.headings.forEach((heading, i) => {
    const name = (heading ?? "").trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    const values = question.sampleRows.map((row) => (row[i] ?? "").trim()).filter(Boolean).slice(0, 3);
    out.push({ heading: name, examples: values.map((v) => (v.length > 24 ? `${v.slice(0, 23)}…` : v)).join(", ") });
  });
  return out;
}

/** The engine's guesses, kept only where the heading is really in the file. */
export function startingChoices(question: ColumnQuestion): Choices {
  const headings = new Set(columnChoices(question).map((c) => c.heading));
  const out: Choices = {};
  for (const { field } of columnFields(question)) {
    const guess = question.guesses[field]?.trim();
    if (guess && headings.has(guess)) out[field] = guess;
  }
  return out;
}

const lowerFirst = (text: string) => (text ? text[0].toLowerCase() + text.slice(1) : text);

/** What is wrong with the choices, in plain words, or null when they can be saved. */
export function columnProblem(question: ColumnQuestion, choices: Choices): string | null {
  const fields = columnFields(question);
  const missing = fields.filter((f) => f.required && !choices[f.field]);
  if (missing.length > 0) return `Choose a column for ${missing.map((f) => lowerFirst(f.label)).join(" and ")}.`;
  const used = new Map<string, string>();
  for (const f of fields) {
    const heading = choices[f.field];
    if (!heading) continue;
    const other = used.get(heading);
    if (other) return `"${heading}" is chosen for both ${lowerFirst(other)} and ${lowerFirst(f.label)}. Pick a different column for one of them.`;
    used.set(heading, f.label);
  }
  return null;
}

/** The answer as the engine wants it: { field: heading }, without the fields left as "Not in this file". */
export function toMapping(choices: Choices): Record<string, string> {
  return Object.fromEntries(Object.entries(choices).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "" && entry[1] !== NOT_IN_FILE));
}
