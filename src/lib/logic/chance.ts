// Chance of giving, from the food bank's own history. No model and no outside data.
// It looks one year back: donors who were in the same position on the same date last year,
// and how many of them went on to give by the end of that fiscal year (June 30).
// It is what similar donors did last year, not a prediction about one person.

import type { Chance, Gift, IsoDate } from "@/types";
import { addYears, fiscalMonthPosition, fiscalYearEnd, fiscalYearOf, monthOf } from "./dates";
import { giftStatsByDonor, position, type GiftStats } from "./profile";

/** Never show a percentage from fewer similar donors than this. */
export const MIN_SIMILAR = 20;

interface LapsedKey {
  /** Their usual giving month is still ahead in the fiscal year. */
  ahead: boolean;
  /** More than one gift last fiscal year. */
  several: boolean;
  /** Also gave the fiscal year before. */
  before: boolean;
}

export function lapsedKey(s: GiftStats, asOf: IsoDate): LapsedKey {
  const { fy, gaveBefore } = position(s, asOf);
  return {
    ahead: s.usualMonth !== null && fiscalMonthPosition(s.usualMonth) >= fiscalMonthPosition(monthOf(asOf)),
    several: (s.countByFy.get(fy - 1) ?? 0) > 1,
    before: gaveBefore,
  };
}

interface Tally {
  gave: number;
  total: number;
}
const share = (t: Tally): number => Math.round((100 * t.gave) / t.total);

export interface ChanceTable {
  /** For a donor who gave last fiscal year and not yet this year. */
  forLapsed(s: GiftStats, asOf: IsoDate): Chance | null;
  /** For a donor whose first gift was this season. */
  forNewDonor(): Chance | null;
}

/** Builds the look-back once; ask it per donor afterwards. */
export function buildChanceTable(gifts: Gift[], asOf: IsoDate): ChanceTable {
  const then = addYears(asOf, -1);
  const fyThen = fiscalYearOf(then);
  const windowEnd = fiscalYearEnd(fyThen) < asOf ? fiscalYearEnd(fyThen) : asOf;
  const statsThen = giftStatsByDonor(gifts, then);

  // Who gave a dollar gift after that date and by the end of that fiscal year.
  const gaveAfter = new Set<string>();
  for (const g of gifts) {
    if (g.amount > 0 && g.kind !== "in_kind" && g.gift_date > then && g.gift_date <= windowEnd) gaveAfter.add(g.constituent_id);
  }

  const lapsed: { key: LapsedKey; gave: boolean }[] = [];
  const newDonors: Tally = { gave: 0, total: 0 };
  const seasonStartThen = `${fyThen - 1}-10-01`;
  for (const [id, s] of statsThen) {
    const p = position(s, then);
    if (p.gaveLast && !p.gaveThis) lapsed.push({ key: lapsedKey(s, then), gave: gaveAfter.has(id) });
    if (s.firstCashDate !== null && s.firstCashDate >= seasonStartThen && s.cashGiftCount === 1) {
      newDonors.total++;
      if (gaveAfter.has(id)) newDonors.gave++;
    }
  }

  const tally = (match: (k: LapsedKey) => boolean): Tally => {
    const group = lapsed.filter((d) => match(d.key));
    return { gave: group.filter((d) => d.gave).length, total: group.length };
  };

  return {
    forLapsed(s, asOfNow) {
      const k = lapsedKey(s, asOfNow);
      const years = k.before ? "gave the two years before" : "gave the year before only";
      const count = k.several ? "several gifts that year" : "one gift that year";
      const timing = k.ahead ? "usual giving month still ahead" : "usual giving month already past";
      // Start with the closest match; widen the group until it has enough donors.
      const steps: { t: Tally; basis: string }[] = [
        { t: tally((o) => o.ahead === k.ahead && o.several === k.several && o.before === k.before), basis: `${years}, ${count}, ${timing}` },
        { t: tally((o) => o.ahead === k.ahead && o.before === k.before), basis: `${years}, ${timing}` },
        { t: tally((o) => o.before === k.before), basis: years },
        { t: tally(() => true), basis: "gave the year before, nothing yet by this date" },
      ];
      const found = steps.find((step) => step.t.total >= MIN_SIMILAR);
      return found ? { percent: share(found.t), similarCount: found.t.total, basis: found.basis } : null;
    },
    forNewDonor() {
      if (newDonors.total < MIN_SIMILAR) return null;
      return { percent: share(newDonors), similarCount: newDonors.total, basis: "first gift in the same season last year; gave again by June" };
    },
  };
}
