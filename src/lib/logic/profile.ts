// What the gift records say about each donor on a given date. Pure.
// Everything is counted from the gift rows, never from the export's summary columns,
// and only from gifts on or before the date asked for, so the same code can look a year back.

import type { Gift, IsoDate } from "@/types";
import { fiscalYearOf, monthOf } from "./dates";
import { CAPACITY_METHODS } from "./settings";

export interface GiftStats {
  /** Dollars given per fiscal year. In-kind gifts are $0 and are not counted here. */
  cashByFy: Map<number, number>;
  /** Number of dollar gifts per fiscal year. */
  countByFy: Map<number, number>;
  cashGiftCount: number;
  firstCashDate: IsoDate | null;
  lastCash: { date: IsoDate; amount: number } | null;
  /** The month they most often give in (one-off gifts only). null if they have none. */
  usualMonth: number | null;
  lastRecurringDate: IsoDate | null;
  /** e.g. ["DAF grant"]: ways of giving that suggest capacity. */
  capacityMethods: string[];
  lastInKindDate: IsoDate | null;
  /** Amounts of one-time, sponsorship and grant gifts, oldest first: what a suggested ask is based on. */
  askGifts: number[];
}

function emptyStats(): GiftStats {
  return {
    cashByFy: new Map(),
    countByFy: new Map(),
    cashGiftCount: 0,
    firstCashDate: null,
    lastCash: null,
    usualMonth: null,
    lastRecurringDate: null,
    capacityMethods: [],
    lastInKindDate: null,
    askGifts: [],
  };
}

/** One pass over the gifts. Returns stats for every donor who has a gift on or before `asOf`. */
export function giftStatsByDonor(gifts: Gift[], asOf: IsoDate): Map<string, GiftStats> {
  const sorted = gifts.filter((g) => g.gift_date <= asOf).sort((a, b) => (a.gift_date < b.gift_date ? -1 : a.gift_date > b.gift_date ? 1 : a.gift_id < b.gift_id ? -1 : 1));
  const stats = new Map<string, GiftStats>();
  const months = new Map<string, number[]>();

  for (const g of sorted) {
    let s = stats.get(g.constituent_id);
    if (!s) {
      s = emptyStats();
      stats.set(g.constituent_id, s);
    }
    if (g.kind === "in_kind" || g.amount <= 0) {
      if (g.kind === "in_kind") s.lastInKindDate = g.gift_date;
      continue;
    }
    const fy = fiscalYearOf(g.gift_date);
    s.cashByFy.set(fy, (s.cashByFy.get(fy) ?? 0) + g.amount);
    s.countByFy.set(fy, (s.countByFy.get(fy) ?? 0) + 1);
    s.cashGiftCount++;
    if (s.firstCashDate === null) s.firstCashDate = g.gift_date;
    s.lastCash = { date: g.gift_date, amount: g.amount };
    if (g.kind === "recurring") {
      s.lastRecurringDate = g.gift_date;
    } else {
      let m = months.get(g.constituent_id);
      if (!m) {
        m = new Array(13).fill(0);
        months.set(g.constituent_id, m);
      }
      m[monthOf(g.gift_date)]++;
    }
    const method = g.payment_method.toLowerCase();
    if (CAPACITY_METHODS.includes(method) && !s.capacityMethods.includes(g.payment_method)) s.capacityMethods.push(g.payment_method);
    if (g.kind === "one_time" || g.kind === "sponsorship" || g.kind === "grant") s.askGifts.push(g.amount);
  }

  for (const [id, m] of months) {
    const s = stats.get(id)!;
    let best = 0;
    for (let month = 1; month <= 12; month++) {
      // On a tie, the later month in the calendar year wins: most giving here is at year end.
      if (m[month] > 0 && m[month] >= (m[best] ?? 0)) best = month;
    }
    s.usualMonth = best === 0 ? null : best;
  }
  return stats;
}

export const NO_GIFTS: GiftStats = emptyStats();

/** Where a donor stands on a date: gave last fiscal year? this one? the one before? */
export function position(s: GiftStats, asOf: IsoDate) {
  const fy = fiscalYearOf(asOf);
  const gave = (year: number) => (s.cashByFy.get(year) ?? 0) > 0;
  return { fy, gaveThis: gave(fy), gaveLast: gave(fy - 1), gaveBefore: gave(fy - 2) };
}

/** Average given per fiscal year in the years they gave. The current, unfinished year counts only if it is the only one. */
export function yearlyValue(s: GiftStats, asOf: IsoDate, monthlyAmount: number | null): number {
  const fy = fiscalYearOf(asOf);
  const past = [...s.cashByFy.entries()].filter(([year, total]) => year < fy && total > 0).map(([, total]) => total);
  const average = past.length > 0 ? past.reduce((a, b) => a + b, 0) / past.length : (s.cashByFy.get(fy) ?? 0);
  const monthly = monthlyAmount !== null && monthlyAmount > 0 ? monthlyAmount * 12 : 0;
  return Math.max(average, monthly);
}

/** Fiscal years given in a row, ending with this year if they have given this year, else last year. */
export function yearsInARow(s: GiftStats, asOf: IsoDate): number {
  const { fy, gaveThis } = position(s, asOf);
  let year = gaveThis ? fy : fy - 1;
  let count = 0;
  while ((s.cashByFy.get(year) ?? 0) > 0) {
    count++;
    year--;
  }
  return count;
}

/** Last fiscal year against the average of the two before it. null when there is nothing to compare. */
export function trend(s: GiftStats, asOf: IsoDate): "up" | "down" | "flat" | null {
  const fy = fiscalYearOf(asOf);
  const last = s.cashByFy.get(fy - 1) ?? 0;
  const before = [s.cashByFy.get(fy - 2) ?? 0, s.cashByFy.get(fy - 3) ?? 0].filter((v) => v > 0);
  if (last <= 0 || before.length === 0) return null;
  const base = before.reduce((a, b) => a + b, 0) / before.length;
  if (last > base * 1.15) return "up";
  if (last < base * 0.85) return "down";
  return "flat";
}
