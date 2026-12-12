// Different ways to order the same donors. Each is one of the things the tool already
// works out, shown on its own. "Best overall" is the formula that combines them.

import type { RankedDonor } from "@/types";

export type SortKey =
  | "priority"
  | "chance"
  | "expected_value"
  | "yearly_value"
  | "connection"
  | "loyalty"
  | "suggested_ask"
  | "likelihood"
  | "size"
  | "model_chance"
  | "model_expected";

export const SORT_OPTIONS: { key: SortKey; label: string; description: string; needsEngine: boolean }[] = [
  { key: "priority", label: "Best overall", description: "The formula's own rank: Likelihood times Size.", needsEngine: false },
  { key: "likelihood", label: "Likelihood: will they give?", description: "Giving habit, timing and connection, scored 0 to 100.", needsEngine: true },
  { key: "size", label: "Size: how much?", description: "Past giving and capacity, scored 0 to 100.", needsEngine: true },
  { key: "chance", label: "Most likely to give by June", description: "What share of similar donors gave by June last year.", needsEngine: false },
  { key: "expected_value", label: "Most expected dollars", description: "Yearly value times the chance of giving by June.", needsEngine: false },
  { key: "yearly_value", label: "Largest donors", description: "Average given per fiscal year.", needsEngine: false },
  { key: "connection", label: "Most connected", description: "Tours, volunteering, events, pledges and good contacts.", needsEngine: false },
  { key: "loyalty", label: "Most loyal", description: "Fiscal years given in a row.", needsEngine: false },
  { key: "suggested_ask", label: "Largest suggested ask", description: "The top of the suggested ask range, from past gifts.", needsEngine: false },
  { key: "model_chance", label: "Model: most likely in 60 days", description: "The Python engine's learned chance of a gift in the next 60 days.", needsEngine: true },
  { key: "model_expected", label: "Model: most dollars in 60 days", description: "The Python engine's chance times its likely gift.", needsEngine: true },
];

// A missing value sorts last, never as zero.
const value: Record<SortKey, (r: RankedDonor) => number> = {
  priority: (r) => r.priority,
  chance: (r) => r.chance?.percent ?? -1,
  expected_value: (r) => r.expectedValue,
  yearly_value: (r) => r.yearlyValue,
  connection: (r) => r.connectionBoost,
  loyalty: (r) => r.yearsInARow,
  suggested_ask: (r) => r.suggestedAsk?.high ?? -1,
  likelihood: (r) => r.likelihood ?? -1,
  size: (r) => r.size ?? -1,
  model_chance: (r) => r.model?.chance60Pct ?? -1,
  model_expected: (r) => r.model?.expected60 ?? -1,
};

/**
 * Returns a new list in the chosen order, with rank renumbered from 1.
 * Ties fall back to the overall priority, then yearly value, then the donor ID, so the order is always the same.
 * Sorting never adds anyone: do-not-solicit and recently contacted donors were left out before this.
 */
export function sortDonors(donors: RankedDonor[], key: SortKey): RankedDonor[] {
  const by = value[key];
  return [...donors]
    .sort((a, b) => by(b) - by(a) || b.priority - a.priority || b.yearlyValue - a.yearlyValue || (a.constituent_id < b.constituent_id ? -1 : 1))
    .map((r, i) => ({ ...r, rank: i + 1 }));
}
