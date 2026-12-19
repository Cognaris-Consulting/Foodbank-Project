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
  | "model_band";

export const SORT_OPTIONS: { key: SortKey; label: string; description: string; needsEngine: boolean }[] = [
  { key: "priority", label: "Best overall", description: "The formula's own rank: Likelihood times Size.", needsEngine: false },
  { key: "likelihood", label: "Giving signals", description: "Giving habit, timing and connection, scored 0 to 100. A score, not a percentage.", needsEngine: true },
  { key: "size", label: "Gift size", description: "Past giving and capacity, scored 0 to 100.", needsEngine: true },
  { key: "chance", label: "Donors like this gave most often", description: "The share of similar donors who gave, counted from past years. A group rate.", needsEngine: false },
  { key: "expected_value", label: "Most expected dollars", description: "The group rate times the likely gift. Unknown goes last.", needsEngine: false },
  { key: "yearly_value", label: "Largest donors", description: "Average given per fiscal year.", needsEngine: false },
  { key: "connection", label: "Most connected", description: "Tours, volunteering, events, pledges and good contacts.", needsEngine: false },
  { key: "loyalty", label: "Most loyal", description: "Fiscal years given in a row.", needsEngine: false },
  { key: "suggested_ask", label: "Largest suggested ask", description: "The top of the suggested ask range, from past gifts.", needsEngine: false },
  { key: "model_band", label: "Prediction model's order", description: "The Python engine's own ranking (high, medium and low groups). Shown for interest.", needsEngine: true },
];

// A missing value sorts last, never as zero.
const value: Record<SortKey, (r: RankedDonor) => number> = {
  priority: (r) => r.priority,
  chance: (r) => r.chance?.percent ?? -1,
  expected_value: (r) => r.expectedValue ?? -1,
  yearly_value: (r) => r.yearlyValue,
  connection: (r) => r.connectionBoost,
  loyalty: (r) => r.yearsInARow,
  suggested_ask: (r) => r.suggestedAsk?.high ?? -1,
  likelihood: (r) => r.likelihood ?? -1,
  size: (r) => r.size ?? -1,
  model_band: (r) => (r.model ? r.model.rankOf - r.model.rank : -1),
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
