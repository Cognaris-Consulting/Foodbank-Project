// Tracking: for each contact type, how many contacts were followed by a gift within 60 days,
// beside the same donors a year earlier. A tracked count, not proof the contact caused the gift.

import type { DonorData, IsoDate, TrackingCount } from "@/types";
import { addDays, addYears } from "./dates";

export const FOLLOW_UP_DAYS = 60;

export function trackingCounts(data: DonorData, asOf: IsoDate): TrackingCount[] {
  const giftDates = new Map<string, IsoDate[]>();
  for (const g of data.gifts) {
    if (g.amount <= 0 || g.kind === "in_kind" || g.gift_date > asOf) continue;
    const list = giftDates.get(g.constituent_id);
    if (list) list.push(g.gift_date);
    else giftDates.set(g.constituent_id, [g.gift_date]);
  }
  const gaveBetween = (id: string, after: IsoDate, until: IsoDate) => (giftDates.get(id) ?? []).some((date) => date > after && date <= until);

  const counts = new Map<string, TrackingCount>();
  for (const c of data.contacts) {
    // Only contacts old enough for the full 60 days to have passed.
    if (addDays(c.date, FOLLOW_UP_DAYS) > asOf) continue;
    let row = counts.get(c.contact_type);
    if (!row) {
      row = { contact_type: c.contact_type, contacts: 0, followedByGift: 0, sameDonorsYearEarlier: 0 };
      counts.set(c.contact_type, row);
    }
    row.contacts++;
    if (gaveBetween(c.constituent_id, c.date, addDays(c.date, FOLLOW_UP_DAYS))) row.followedByGift++;
    const yearEarlier = addYears(c.date, -1);
    if (gaveBetween(c.constituent_id, yearEarlier, addDays(yearEarlier, FOLLOW_UP_DAYS))) row.sameDonorsYearEarlier++;
  }
  return [...counts.values()].sort((a, b) => b.contacts - a.contacts || (a.contact_type < b.contact_type ? -1 : 1));
}
