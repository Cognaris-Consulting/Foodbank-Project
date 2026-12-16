// The formula and the three lists from docs/plan.md. Pure: typed data and settings in, lists out.
//
//   Priority = size among similar donors x risk x (1 + capacity boost + connection boost)

import type {
  CallLists,
  CapacityRow,
  Contact,
  Donor,
  DonorData,
  FactorNote,
  IsoDate,
  NextStep,
  RankedDonor,
  RiskSituation,
  Settings,
  SuggestedAsk,
  ThankItem,
} from "@/types";
import { buildChanceTable } from "./chance";
import { addDays, addYears, daysBetween, dollars, fiscalYearOf, monthName, monthOf, shortDate } from "./dates";
import { giftStatsByDonor, NO_GIFTS, position, trend, yearlyValue, yearsInARow, type GiftStats } from "./profile";
import { DEFAULT_SETTINGS, FACTOR_WEIGHTS as W, GOOD_OUTCOMES, MONTHLY_STILL_ARRIVING_DAYS, REAL_CONTACT_TYPES } from "./settings";

// ---------------------------------------------------------------- small helpers

function nextStepFor(d: Donor): NextStep {
  if (d.has_phone === true) return "call";
  if (d.has_email === true) return "email";
  return "card";
}

interface ContactFacts {
  last: Contact | null;
  lastReal: Contact | null;
  tourInLastYear: boolean;
  goodContactInLastYear: boolean;
  /** The latest "will give at year end" in the last 12 months. */
  lastPledgeDate: IsoDate | null;
}

function contactFactsByDonor(contacts: Contact[], asOf: IsoDate): Map<string, ContactFacts> {
  const yearAgo = addYears(asOf, -1);
  const facts = new Map<string, ContactFacts>();
  const sorted = contacts.filter((c) => c.date <= asOf).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const c of sorted) {
    let f = facts.get(c.constituent_id);
    if (!f) {
      f = { last: null, lastReal: null, tourInLastYear: false, goodContactInLastYear: false, lastPledgeDate: null };
      facts.set(c.constituent_id, f);
    }
    const type = c.contact_type.toLowerCase();
    f.last = c;
    if (REAL_CONTACT_TYPES.includes(type)) f.lastReal = c;
    if (c.date > yearAgo) {
      if (type === "warehouse tour") f.tourInLastYear = true;
      if (GOOD_OUTCOMES.includes(c.outcome.toLowerCase())) f.goodContactInLastYear = true;
      if (c.outcome.toLowerCase() === "will give at year end") f.lastPledgeDate = c.date;
    }
  }
  return facts;
}

/** Where each value ranks among the others, 0 to 100. Ties share the middle of their range. */
function percentiles(values: Map<string, number>): Map<string, number> {
  const positive = [...values.values()].filter((v) => v > 0).sort((a, b) => a - b);
  const result = new Map<string, number>();
  const n = positive.length;
  for (const [id, v] of values) {
    if (v <= 0 || n === 0) {
      result.set(id, 0);
      continue;
    }
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (positive[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    const below = lo;
    let above = lo;
    while (above < n && positive[above] === v) above++;
    result.set(id, n === 1 ? 100 : Math.round((100 * (below + (above - below - 1) / 2)) / (n - 1)));
  }
  return result;
}

// ------------------------------------------------------------- suggested ask

function roundAsk(amount: number): number {
  const step = amount < 100 ? 5 : amount < 1000 ? 25 : amount < 10000 ? 100 : 500;
  return Math.max(step, Math.round(amount / step) * step);
}

/** A starting point for a conversation, from past one-time, sponsorship and grant gifts. Not a prediction. */
export function suggestedAsk(s: GiftStats, situation: RiskSituation): SuggestedAsk | null {
  if (situation === "card_failed") return null; // the ask is to update the card, not a new amount
  const gifts = [...s.askGifts].sort((a, b) => a - b);
  if (gifts.length === 0) return null;
  const mid = gifts.length >> 1;
  const typical = gifts.length % 2 === 1 ? gifts[mid] : (gifts[mid - 1] + gifts[mid]) / 2;
  const largest = gifts[gifts.length - 1];
  return {
    low: roundAsk(typical),
    high: roundAsk(typical * 1.5),
    basis: gifts.length === 1 ? `Based on one gift of ${dollars(typical)}.` : `Usually gives ${dollars(typical)}. Largest gift ${dollars(largest)}.`,
  };
}

// --------------------------------------------------------------------- factors

function capacityNotes(s: GiftStats, row: CapacityRow | undefined, d: Donor): FactorNote[] {
  const notes: FactorNote[] = [];
  const add = (label: string, boost: number, invented: boolean) => {
    if (boost > 0) notes.push({ group: "capacity", label, boost, invented });
  };
  if (s.capacityMethods.length > 0) add(`Has given through ${s.capacityMethods.join(", ").toLowerCase().replace("daf grant", "a donor-advised fund")}`, W.plannedGiftVehicle, false);
  if (!row) return notes;
  // Home and property columns count only when the address match was good.
  if (row.match_confidence === "high" || row.match_confidence === "medium") {
    if (row.home_value_band) add(`Home value band ${row.home_value_band.replace(/_/g, " ")}`, W.homeValue[row.home_value_band], true);
    if (row.years_in_home_band) add(`In the home ${row.years_in_home_band.replace(/_/g, " ")} years`, W.yearsInHome[row.years_in_home_band], true);
    if (row.property_count !== null && row.property_count >= 2) add(`${row.property_count} properties`, W.otherProperties, true);
    if (row.large_land === true) add("Large land (10 acres or more)", W.largeLand, true);
  }
  if (d.constituent_type === "Foundation") {
    if (row.foundation_assets_band) add(`Foundation assets ${row.foundation_assets_band.replace(/_/g, " ")}`, W.foundationAssets[row.foundation_assets_band], true);
    if (row.foundation_grants_band) add(`Foundation grants paid ${row.foundation_grants_band.replace(/_/g, " ")}`, W.foundationGrants[row.foundation_grants_band], true);
  }
  return notes;
}

function connectionNotes(d: Donor, s: GiftStats, c: ContactFacts | undefined, asOf: IsoDate): FactorNote[] {
  const notes: FactorNote[] = [];
  const add = (group: "connection" | "momentum", label: string, boost: number) => notes.push({ group, label, boost, invented: false });
  const hours = d.volunteer_hours_last_12_mo ?? 0;
  const pledge = c?.lastPledgeDate ?? null;
  if (pledge !== null && (s.lastCash === null || s.lastCash.date <= pledge)) {
    add("connection", `Said on ${shortDate(pledge)} they will give at year end; no gift since`, W.openPledge);
  }
  if (c?.tourInLastYear) add("connection", "Toured the warehouse in the last 12 months", W.warehouseTour);
  if (hours >= 12) add("connection", `Volunteered ${hours} hours in the last 12 months`, W.volunteerMany);
  else if (hours > 0) add("connection", `Volunteered ${hours} hours in the last 12 months`, W.volunteerSome);
  if (d.events_attended.length > 0) add("connection", `Came to ${d.events_attended.length} event${d.events_attended.length > 1 ? "s" : ""}`, W.events);
  if (c?.goodContactInLastYear) add("connection", "A good contact in the last 12 months", W.goodContact);
  if (s.lastInKindDate !== null && s.lastInKindDate > addYears(asOf, -1)) add("connection", "Ran a food drive in the last 12 months", W.foodDrive);

  const row = yearsInARow(s, asOf);
  if (row >= 3) add("momentum", `Has given ${row} fiscal years in a row`, W.yearsInARow);
  if (trend(s, asOf) === "up") add("momentum", "Giving is up on the two years before", W.givingUp);
  if (s.usualMonth !== null) {
    const now = monthOf(asOf);
    if (s.usualMonth === now || s.usualMonth === (now % 12) + 1) add("momentum", `Usually gives in ${monthName(s.usualMonth)}`, W.usualMonthNow);
  }
  return notes;
}

const sumCapped = (notes: FactorNote[], cap: number) => Math.min(cap, notes.reduce((total, n) => total + n.boost, 0));

// --------------------------------------------------------------------- reasons

function reasonFor(situation: RiskSituation, d: Donor, s: GiftStats, asOf: IsoDate, checkStatus: boolean, notes: FactorNote[]): string {
  const fy = fiscalYearOf(asOf);
  const lastYear = s.cashByFy.get(fy - 1) ?? 0;
  let text: string;
  if (situation === "card_failed") {
    const monthly = d.monthly_amount !== null ? ` (${dollars(d.monthly_amount)} a month)` : "";
    text = checkStatus
      ? `Check status: marked "card failed"${monthly}, but a monthly gift arrived ${shortDate(s.lastRecurringDate!)}.`
      : `Monthly card failed${monthly}. Last monthly gift ${s.lastRecurringDate ? shortDate(s.lastRecurringDate) : "not on file"}.`;
  } else if (situation === "first_gift_this_season") {
    text = `First gift this season: ${dollars(s.lastCash!.amount)} on ${shortDate(s.firstCashDate!)}.`;
  } else {
    const yearEnd = s.usualMonth === null || s.usualMonth >= 11;
    const lead = yearEnd ? "Year-end giver, nothing yet this year." : `Usually gives in ${monthName(s.usualMonth!)}; nothing yet this year.`;
    text =
      situation === "lapsed_two_years"
        ? `${lead} Gave ${dollars(lastYear)} last year and gave the year before.`
        : `${lead} Gave ${dollars(lastYear)} last year, their first year.`;
    if (checkStatus) text += " Check status: the monthly status and the gift records disagree.";
  }
  // Add the strongest connection, so the caller has something to open with.
  const best = notes.filter((n) => n.group === "connection").sort((a, b) => b.boost - a.boost)[0];
  if (best) text += ` ${best.label}.`;
  return text;
}

// ------------------------------------------------------------------- the lists

/**
 * The Director of Development's donors: assigned to the Director, and every foundation. The one copy of this
 * rule on the screen side (the board leaves these donors off); the Python formula has the same rule.
 */
export const isDirectors = (d: Pick<Donor, "constituent_type" | "assigned_to">) =>
  d.constituent_type === "Foundation" || (d.assigned_to ?? "").toLowerCase().includes("director");

/** Builds the three lists. `settings` defaults to DEFAULT_SETTINGS; pass the sliders' values to change it. */
export function buildCallLists(data: DonorData, settings: Settings = DEFAULT_SETTINGS): CallLists {
  const asOf = settings.asOf;
  const stats = giftStatsByDonor(data.gifts, asOf);
  const contacts = contactFactsByDonor(data.contacts, asOf);
  const capacity = new Map(data.capacity.map((row) => [row.constituent_id, row]));
  const chances = buildChanceTable(data.gifts, asOf);
  const seasonStart = `${fiscalYearOf(asOf) - 1}-10-01`;
  const quietFrom = addDays(asOf, -settings.quietDays);

  // Size is ranked among donors of the same kind: people with people, organizations with organizations.
  const values = { person: new Map<string, number>(), organization: new Map<string, number>() };
  for (const d of data.donors) values[d.kind].set(d.constituent_id, yearlyValue(stats.get(d.constituent_id) ?? NO_GIFTS, asOf, d.monthly_amount));
  const size = { person: percentiles(values.person), organization: percentiles(values.organization) };

  const leftOut = { doNotSolicit: 0, contactedRecently: 0, gaveRecently: 0, noSituation: 0 };
  const restDays = settings.restDaysAfterGift ?? 183;
  const scored: RankedDonor[] = [];

  for (const d of data.donors) {
    const s = stats.get(d.constituent_id) ?? NO_GIFTS;
    const c = contacts.get(d.constituent_id);
    const p = position(s, asOf);

    const monthlyStillArriving = s.lastRecurringDate !== null && daysBetween(s.lastRecurringDate, asOf) <= MONTHLY_STILL_ARRIVING_DAYS;
    let situation: RiskSituation | null = null;
    if (d.monthly_status === "Card failed") situation = "card_failed";
    else if (p.gaveLast && !p.gaveThis) situation = p.gaveBefore ? "lapsed_two_years" : "lapsed_one_year";
    else if (s.firstCashDate !== null && s.firstCashDate >= seasonStart) situation = "first_gift_this_season";

    if (situation === null) {
      leftOut.noSituation++;
      continue;
    }
    if (d.do_not_solicit) {
      leftOut.doNotSolicit++;
      continue;
    }
    if (c?.lastReal && c.lastReal.date >= quietFrom) {
      leftOut.contactedRecently++;
      continue;
    }
    // Six months' rest after a gift before anyone is asked again.
    if ((situation === "lapsed_two_years" || situation === "lapsed_one_year") && s.lastCash !== null && daysBetween(s.lastCash.date, asOf) < restDays) {
      leftOut.gaveRecently++;
      continue;
    }

    // The status column can disagree with the gifts: "failed" or "ended", yet a monthly gift just arrived.
    const checkStatus = (d.monthly_status === "Card failed" || d.monthly_status === "Ended by donor") && monthlyStillArriving;

    const capNotes = capacityNotes(s, capacity.get(d.constituent_id), d);
    const conNotes = connectionNotes(d, s, c, asOf);
    const capacityBoost = sumCapped(capNotes, settings.capacityBoostCap);
    const connectionBoost = sumCapped(conNotes, settings.connectionBoostCap);
    const value = values[d.kind].get(d.constituent_id) ?? 0;
    const sizeAmongSimilar = size[d.kind].get(d.constituent_id) ?? 0;
    const riskWeight = settings.risk[situation];
    const priority = Math.round(sizeAmongSimilar * riskWeight * (1 + capacityBoost + connectionBoost) * 10) / 10;

    const chance =
      p.gaveLast && !p.gaveThis ? chances.forLapsed(s, asOf) : situation === "first_gift_this_season" ? chances.forNewDonor() : null;
    const notes = [...capNotes, ...conNotes];

    scored.push({
      constituent_id: d.constituent_id,
      display_name: d.display_name,
      constituent_type: d.constituent_type,
      kind: d.kind,
      rank: 0,
      priority,
      yearlyValue: Math.round(value),
      sizeAmongSimilar,
      situation,
      riskWeight,
      capacityBoost,
      connectionBoost,
      factors: notes,
      chance,
      // Unknown (no group to count from) is null, shown as "unknown", never $0.
      expectedValue: chance ? Math.round((value * chance.percent) / 100) : null,
      reason: reasonFor(situation, d, s, asOf, checkStatus, notes),
      nextStep: nextStepFor(d),
      checkStatus,
      suggestedAsk: suggestedAsk(s, situation),
      yearsInARow: yearsInARow(s, asOf),
      lastGiftDate: s.lastCash?.date ?? null,
      lastGiftAmount: s.lastCash?.amount ?? null,
      lastContactDate: c?.last?.date ?? null,
      lastContactType: c?.last?.contact_type ?? null,
      isNewDonor: situation === "first_gift_this_season",
    });
  }

  // Highest priority first. Ties: larger yearly value, then donor ID, so the order never depends on file order.
  const byPriority = (a: RankedDonor, b: RankedDonor) =>
    b.priority - a.priority || b.yearlyValue - a.yearlyValue || (a.constituent_id < b.constituent_id ? -1 : 1);
  scored.sort(byPriority);
  const ranked = (list: RankedDonor[]) => list.map((item, i) => ({ ...item, rank: i + 1 }));

  const donorById = new Map(data.donors.map((d) => [d.constituent_id, d]));
  const directors = scored.filter((r) => isDirectors(donorById.get(r.constituent_id)!));
  const rest = scored.filter((r) => !isDirectors(donorById.get(r.constituent_id)!));

  // This week: a few slots held for organizations and for new donors, the rest for people, best first.
  const picked = new Set<string>();
  const take = (from: RankedDonor[], count: number) => {
    for (const r of from) {
      if (count <= 0 || picked.size >= settings.listSize) break;
      if (!picked.has(r.constituent_id)) {
        picked.add(r.constituent_id);
        count--;
      }
    }
  };
  take(rest.filter((r) => r.isNewDonor), settings.newDonorSlots);
  take(rest.filter((r) => r.kind === "organization"), settings.organizationSlots);
  take(rest.filter((r) => r.kind === "person"), settings.listSize);
  take(rest, settings.listSize); // if there were not enough people, fill with whoever is next
  const thisWeek = rest.filter((r) => picked.has(r.constituent_id));

  return {
    asOf,
    thankFirst: buildThankFirst(data, settings),
    thisWeek: ranked(thisWeek),
    forDirector: ranked(directors),
    all: ranked(scored),
    leftOut,
  };
}

/** A gift of $100 or more, or any food drive gift, not thanked after 5 days. Not scored; oldest first. */
export function buildThankFirst(data: DonorData, settings: Settings = DEFAULT_SETTINGS): ThankItem[] {
  const donorById = new Map(data.donors.map((d) => [d.constituent_id, d]));
  const items: ThankItem[] = [];
  for (const g of data.gifts) {
    if (g.acknowledged || g.gift_date > settings.asOf) continue;
    const donor = donorById.get(g.constituent_id);
    if (!donor) continue;
    const foodDrive = g.kind === "in_kind";
    if (!foodDrive && g.amount < settings.thankMinAmount) continue;
    const daysWaiting = daysBetween(g.gift_date, settings.asOf);
    if (daysWaiting < settings.thankAfterDays) continue;
    const what = foodDrive
      ? `Food drive${g.in_kind_pounds !== null ? ` of ${g.in_kind_pounds.toLocaleString("en-US")} lb` : ""}`
      : `${dollars(g.amount)}${g.kind === "recurring" ? " monthly gift" : " gift"}`;
    items.push({
      constituent_id: donor.constituent_id,
      display_name: donor.display_name,
      constituent_type: donor.constituent_type,
      gift_id: g.gift_id,
      gift_date: g.gift_date,
      amount: g.amount,
      in_kind_pounds: g.in_kind_pounds,
      daysWaiting,
      reason: `${what} on ${shortDate(g.gift_date)}, not thanked after ${daysWaiting} days.${donor.do_not_solicit ? " Thank only: do not ask for money." : ""}`,
      nextStep: nextStepFor(donor),
      thankOnly: donor.do_not_solicit === true,
    });
  }
  return items.sort((a, b) => b.daysWaiting - a.daysWaiting || (a.constituent_id < b.constituent_id ? -1 : 1));
}
