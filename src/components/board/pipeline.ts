// Where each donor sits on the board. Pure: lists, files and the activity log in, columns out.
// No clock and no storage: "today" is always the as-of date from the settings.
//
// A donor's column comes from, in order:
//   1. what staff logged in this tool (the latest activity wins),
//   2. the export's own contact log: a real contact inside the quiet period means Contacted or
//      Responded. These are exactly the donors the formula leaves off the lists, so nobody is
//      ever in two places,
//   3. otherwise the first column, ranked by the formula in src/lib/logic.
// A gift that arrives within 60 days of a contact moves the donor to Donated by itself.

import type {
  Activity,
  CallLists,
  CallResult,
  CategoryWeights,
  Chance,
  Channel,
  ConstituentType,
  Contact,
  Donor,
  DonorData,
  Gift,
  IsoDate,
  LogResult,
  NewGiftDonor,
  RankedDonor,
  Settings,
  WaitingOnPromise,
} from "@/types";
import { DEFAULT_SETTINGS, FOLLOW_UP_DAYS, dollars, isDirectors } from "@/lib/logic";
import { addDays, daysBetween } from "@/lib/logic/dates";
import { giftStatsByDonor, yearlyValue } from "@/lib/logic/profile";
import { REAL_CONTACT_TYPES } from "@/lib/logic/settings";
import { sortDonors } from "@/lib/logic/sort";

// ------------------------------------------------------------------ step names

export const STEP_CONTACTED = "Contacted";
export const STEP_RESPONDED = "Responded";
export const STEP_DONATED = "Donated";
export const STEP_THANKED = "Thanked";
/** What the column is called on screen. */
export const stepLabel = (step: string) => (step === STEP_THANKED ? "Donated, thanked" : step);
/** The five columns of the board, left to right. */
export const CORE_STEPS = ["To contact", STEP_CONTACTED, STEP_RESPONDED, STEP_DONATED, STEP_THANKED];

/** Donated or Donated, thanked: the donor has given. */
export const isDonatedStep = (step: string) => step === STEP_DONATED || step === STEP_THANKED;

/** One colour per column: the dot beside its name, and its glow while a card is dragged over it. */
export const STEP_COLOR: Record<string, string> = {
  "To contact": "#3b6fe0",
  [STEP_CONTACTED]: "#e08a00",
  [STEP_RESPONDED]: "#8257e5",
  [STEP_DONATED]: "#009927",
  [STEP_THANKED]: "#0b8f8a",
};
export const stepColor = (step: string) => STEP_COLOR[step] ?? "#6b6b6b";

/** How long a card has been waiting for someone, and how red that should make it. */
export interface Overdue {
  days: number;
  /** 0 = fine, 1 = as red as it gets. */
  heat: number;
  /** "Waiting 12 days for a thank-you" */
  label: string;
}

function overdueOf(days: number, fineUntil: number, worstAt: number, what: string): Overdue | null {
  if (days <= fineUntil) return null;
  const heat = Math.min(1, (days - fineUntil) / (worstAt - fineUntil));
  return { days, heat, label: `Waiting ${days} days ${what}` };
}

// ----------------------------------------------------------------------- types

/** How a donor was reached. "met" covers meetings, tours and event conversations from the export. */
export type TouchKind = Channel | "met";

export interface HistoryEntry {
  key: string;
  date: IsoDate;
  /** "tool" = logged here. "export" = read from the contact log in the files. */
  source: "tool" | "export";
  /** null = the card was only moved to another step. */
  kind: TouchKind | null;
  /** "Called", "Met", "Moved to Responded"... */
  verb: string;
  /** "left voicemail", "will give at year end", or "". */
  detail: string;
  notes: string;
  /** Staff role, when the export says who made the contact. */
  by: string | null;
  responded: boolean;
  /** A contact that starts the quiet period: a call, meeting or tour (and, from the back end's contact kinds, an email or letter). */
  real: boolean;
  activityId: string | null;
}

export interface BoardCard {
  /** Unique on the board: the donor ID. */
  key: string;
  constituentId: string;
  name: string;
  type: ConstituentType;
  /** Who the donor is assigned to: set in this tool when it was, otherwise the export's value. */
  owner: string | null;
  /** The export's own value, for when the tool's assignment is taken back. */
  exportOwner: string | null;
  /** The assignee was set in this tool and differs from the export: the CRM needs updating. */
  ownerSetHere: boolean;
  step: string;
  /** Rank on the list in view. null once the donor has left the first column. */
  rank: number | null;
  ranked: RankedDonor | null;
  yearlyValue: number | null;
  chance: Chance | null;
  /** Group rate x likely gift. null = unknown (shown as "unknown", never $0). */
  expectedValue: number | null;
  statusLine: string;
  touches: TouchKind[];
  checkStatus: boolean;
  history: HistoryEntry[];
  lastActivityDate: IsoDate | null;
  /** Dollars given after the first contact. Only set in Donated and Thanked. */
  givenSinceContact: number;
  /** Labels staff put on this donor, such as "Board contact". */
  labels: string[];
  hasPhone: boolean | null;
  hasEmail: boolean | null;
  /** The number and address, when the export has them. Shown on screen only. */
  phone: string | null;
  email: string | null;
  /** In Donated with a gift since contact at or above the thank-you call threshold: the CEO calls to thank. */
  bigGift: boolean;
  /** Set when the card has sat too long: no follow-up, or no thank-you. */
  overdue: Overdue | null;
  /** "expected_value" when To contact is ordered by expected dollars and this card is on it. */
  orderedBy?: ListOrder;
  /** They said they would give. `due`: the follow-up date has come and no gift yet (top of To contact). */
  promise?: CardPromise | null;
  /** Gifts that arrived since the last import and have not been thanked yet (top of Donated). */
  newGift?: CardNewGift | null;
  /** In Donated and not yet thanked: counted in the column's "to thank". */
  awaitingThanks?: boolean;
}

export interface CardPromise {
  promisedOn: IsoDate;
  followUpOn: IsoDate;
  due: boolean;
}

export interface CardNewGift {
  /** Their new gifts added up. */
  amount: number;
  /** The latest new gift. */
  date: IsoDate;
  count: number;
  forCeo: boolean;
}

/** A blank name shows the donor ID, so a card is never nameless. */
export const nameOf = (name: string | null | undefined, constituentId: string) => (name ?? "").trim() || constituentId;

/** How To contact is ordered: the formula's priority, or expected dollars (chance x likely gift). */
export type ListOrder = "priority" | "expected_value";

/** What Settings saves when a "What matters most?" choice is picked. A weight preset turns expected-dollars order off. */
export const presetPatch = (weights: CategoryWeights): Pick<Settings, "weights" | "orderBy"> => ({ weights, orderBy: "priority" });
/** "Highest return per call": the order only. The weights are left exactly as they are. */
export const highestReturnPatch = (): Pick<Settings, "orderBy"> => ({ orderBy: "expected_value" });

export interface ColumnTotals {
  yearlyValue: number;
  expectedValue: number;
  givenSinceContact: number;
}

export interface BoardColumn {
  step: string;
  /** How the cards are ordered. Only To contact can be ordered by expected dollars. */
  order?: ListOrder;
  cards: BoardCard[];
  totals: ColumnTotals;
}

export type LastActivityFilter = "any" | "never" | "week" | "month" | "older";

/** The questions the brief asks: whose card failed, who gave last year and not this, who is new, who volunteers. */
export type ReasonFilter = "all" | "card_failed" | "lapsed" | "new" | "volunteer" | "pledge";

export interface BoardFilters {
  query: string;
  reason: ReasonFilter;
  /** "all", or one of the labels staff made. */
  label: string;
  /** "all", "unassigned" or an owner's name. */
  owner: string;
  lastActivity: LastActivityFilter;
}

export const NO_FILTERS: BoardFilters = { query: "", reason: "all", label: "all", owner: "all", lastActivity: "any" };

/** A card stays in Donated this many days after the gift. Then the donor is a possible donor again. */
export const DONATED_STAYS_DAYS = 183; // six months' rest after a gift, the same as the formula's rest period

export const filtersActive = (f: BoardFilters) => f.query.trim() !== "" || f.reason !== "all" || f.label !== "all" || f.owner !== "all" || f.lastActivity !== "any";

// --------------------------------------------------------------------- wording

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 16", with the year only when it differs from the as-of year. */
export function dayMonth(date: IsoDate, asOf: IsoDate): string {
  const text = `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ""} ${Number(date.slice(8, 10))}`;
  return date.slice(0, 4) === asOf.slice(0, 4) ? text : `${text}, ${date.slice(0, 4)}`;
}

/** "today", "yesterday", "3 days ago", then a date. */
export function whenLabel(date: IsoDate, asOf: IsoDate): string {
  const days = daysBetween(date, asOf);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days <= 14) return `${days} days ago`;
  return dayMonth(date, asOf);
}

export const TOUCH_LABEL: Record<TouchKind, string> = {
  called: "Called",
  emailed: "Emailed",
  mailed: "Mailed",
  met: "Met",
};

const lowerFirst = (text: string) => (text ? text[0].toLowerCase() + text.slice(1) : text);

// What the export's contact log calls things, turned into the same words the tool uses.
const EXPORT_VERB: Record<string, { verb: string; kind: TouchKind }> = {
  "phone call": { verb: "Called", kind: "called" },
  meeting: { verb: "Met", kind: "met" },
  "warehouse tour": { verb: "Toured the warehouse", kind: "met" },
  "event conversation": { verb: "Spoke at an event", kind: "met" },
  "failed-card follow-up": { verb: "Followed up on the failed card", kind: "called" },
};
const THANK_YOU_CARD = "thank-you card";
const RESPONSE_OUTCOMES = ["good conversation", "interested in backpack program", "asked for a tour", "will give at year end", "updated card"];

/** A gift that is money received: not in kind, not a pledge, a write-off or a refund. */
export function givenMoney(g: Pick<Gift, "amount" | "kind" | "counts_as_money">): boolean {
  return g.amount > 0 && g.counts_as_money !== false && !NOT_MONEY.has(g.kind);
}
const NOT_MONEY = new Set<string>(["in_kind", "pledge", "write_off", "refund"]);

/** The back end's contact kinds, as the board's own words. Thank-you notes are kept for the history only. */
const KIND_TOUCH: Record<string, { verb: string; kind: TouchKind; real: boolean }> = {
  call: { verb: "Called", kind: "called", real: true },
  meeting: { verb: "Met", kind: "met", real: true },
  tour: { verb: "Toured the warehouse", kind: "met", real: true },
  // Emails and letters start the back end's quiet period too, so they put the card in Contacted.
  email: { verb: "Emailed", kind: "emailed", real: true },
  mail: { verb: "Mailed", kind: "mailed", real: true },
  event: { verb: "Spoke at an event", kind: "met", real: false },
};

/** How one row of the export's contact log reads on the board. */
export function exportTouch(c: Pick<Contact, "contact_type" | "contact_kind" | "reached">): { verb: string; kind: TouchKind | null; real: boolean } {
  const type = c.contact_type.toLowerCase();
  if (type === THANK_YOU_CARD || /\bthank|acknowledg|receipt/.test(type)) return { verb: "Thank-you sent", kind: null, real: false };
  const known = EXPORT_VERB[type];
  if (known) return { ...known, real: REAL_CONTACT_TYPES.includes(type) };
  const byKind = c.contact_kind ? KIND_TOUCH[c.contact_kind] : undefined;
  if (byKind) return byKind;
  return { verb: c.contact_type || "Contact", kind: "met", real: false };
}

const RESULT_DETAIL: Record<CallResult, string> = { no_answer: "no answer", left_voicemail: "left voicemail", spoke: "" };

function entryFromActivity(a: Activity): HistoryEntry {
  let verb = `Moved to ${a.step}`;
  let detail = "";
  if (a.result === "promised") {
    verb = "Said they will give";
    detail = a.follow_up_on ? `follow up ${dayMonth(a.follow_up_on, a.date)}` : "";
  } else if (a.channel === "called") {
    verb = a.result === "spoke" ? "Spoke by phone" : "Called";
    detail = a.result ? RESULT_DETAIL[a.result] : "";
  } else if (a.channel === "emailed") verb = "Emailed";
  else if (a.channel === "mailed") verb = "Mailed a card or letter";
  return {
    key: `tool:${a.id}`,
    date: a.date,
    source: "tool",
    kind: a.channel,
    verb,
    detail,
    notes: a.notes,
    by: null,
    responded: a.result === "spoke" || a.result === "promised",
    real: a.channel === "called",
    activityId: a.id,
  };
}

/** "Called 2 days ago · left voicemail" */
export function statusLineFor(entry: HistoryEntry, asOf: IsoDate): string {
  const extra = entry.detail || entry.notes.split("\n")[0].trim();
  return `${entry.verb} ${whenLabel(entry.date, asOf)}${extra ? ` · ${extra}` : ""}`;
}

// -------------------------------------------------------------------- progress

/** Everything known about a donor who has left the first column. */
interface Progress {
  step: string;
  history: HistoryEntry[];
  touches: TouchKind[];
  lastActivityDate: IsoDate | null;
  givenSinceContact: number;
  giftCount: number;
  lastGift: { date: IsoDate; amount: number; acknowledged: boolean } | null;
  /** The gift that put the card in Donated has been thanked (see buildModel): no thank-you timer. */
  giftThanked: boolean;
  hasToolActivity: boolean;
}

export interface BoardSource {
  data: DonorData;
  /** The lists as the formula built them. */
  lists: CallLists;
  /** Every scored donor with the quiet period switched off, to look up donors already in progress. */
  everyone: RankedDonor[];
  settings: Settings;
  activities: Activity[];
  /** Labels staff put on donors, by donor ID. */
  labels?: Record<string, string[]>;
  /** Assignments made in this tool, by donor ID (null = nobody). Kept on this laptop only, never in the export files. */
  assignments?: Record<string, string | null>;
  /** Donors with gifts since the last import, largest first (back end only). Shown at the top of Donated until thanked. */
  newGiftDonors?: NewGiftDonor[];
}

export interface BoardModel {
  donorById: Map<string, Donor>;
  progress: Map<string, Progress>;
  /** The export's contact log per donor, newest first, for donors with nothing in progress. */
  pastContacts: Map<string, HistoryEntry[]>;
  rankedById: Map<string, RankedDonor>;
  yearlyValueOf: (id: string) => number | null;
  source: BoardSource;
  /** Worked out on first use (see promiseOf). */
  latestActivity?: Map<string, Activity>;
}

/** Step to move to after a contact. Never moves a card backwards. */
export function stepAfterContact(steps: string[], current: string, result: CallResult | null): string {
  const target = result === "spoke" ? STEP_RESPONDED : STEP_CONTACTED;
  const at = Math.max(0, steps.indexOf(current));
  const to = steps.indexOf(target);
  return to > at ? target : (steps[at] ?? target);
}

/**
 * Step to move to after a one-click log. A card in Donated moves on to "Donated, thanked" when the donor was reached
 * (reaching them is the thank-you); a call nobody answered, or a promise, leaves it where it is. "Will give later"
 * puts anyone else in Responded. Never moves a card backwards.
 */
export function stepAfterLog(steps: string[], current: string, channel: Channel | null, result: LogResult | null): string {
  if (isDonatedStep(current)) {
    const reached = result !== "promised" && (channel !== "called" || result !== "no_answer");
    return current === STEP_DONATED && reached && steps.includes(STEP_THANKED) ? STEP_THANKED : current;
  }
  return stepAfterContact(steps, current, result === "promised" ? "spoke" : (result as CallResult | null));
}

/** The choices under "Will give later": when to follow up. Each is after today. */
export function promiseDates(today: IsoDate): { key: string; label: string; date: IsoDate }[] {
  const year = Number(today.slice(0, 4));
  // Year end: Dec 15, early enough to ask before the year closes. Past that, Dec 31; on Dec 31, next Dec 15.
  const yearEnd = today < `${year}-12-15` ? `${year}-12-15` : today < `${year}-12-31` ? `${year}-12-31` : `${year + 1}-12-15`;
  return [
    { key: "2w", label: "In 2 weeks", date: addDays(today, 14) },
    { key: "1m", label: "In a month", date: addMonth(today) },
    { key: "ye", label: "At year end", date: yearEnd },
  ];
}

/** The same day next month, or the month's last day when it has no such day (Jan 31 -> Feb 28). */
function addMonth(date: IsoDate): IsoDate {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function buildModel(source: BoardSource): BoardModel {
  const { data, everyone, settings, activities } = source;
  const newGiftDate = new Map((source.newGiftDonors ?? []).map((g) => [g.constituent_id, g.giftDate]));
  const asOf = settings.asOf;
  const steps = settings.steps;
  const donorById = new Map(data.donors.map((d) => [d.constituent_id, d]));
  const rankedById = new Map(everyone.map((r) => [r.constituent_id, r]));

  // Dollar gifts per donor, oldest first.
  const giftsById = new Map<string, { date: IsoDate; amount: number; acknowledged: boolean }[]>();
  for (const g of data.gifts) {
    // A monthly card charge would have arrived anyway, so it does not count as giving after a contact.
    // Pledges, write-offs and refunds are not money received.
    if (!givenMoney(g) || g.kind === "recurring" || g.gift_date > asOf) continue;
    const list = giftsById.get(g.constituent_id);
    const gift = { date: g.gift_date, amount: g.amount, acknowledged: g.acknowledged };
    if (list) list.push(gift);
    else giftsById.set(g.constituent_id, [gift]);
  }
  for (const list of giftsById.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // The export's contact log, per donor. Thank-you cards are kept for the history only.
  const followStart = addDays(asOf, -FOLLOW_UP_DAYS);
  const quietStart = addDays(asOf, -settings.quietDays);
  const exportHistory = new Map<string, HistoryEntry[]>();
  data.contacts.forEach((c, index) => {
    if (c.date > asOf) return;
    const touch = exportTouch(c);
    const outcome = (c.outcome ?? "").toLowerCase();
    const entry: HistoryEntry = {
      key: `export:${index}`,
      date: c.date,
      source: "export",
      kind: touch.kind,
      verb: c.contact_type.toLowerCase() === THANK_YOU_CARD ? "Thank-you card sent" : touch.verb,
      detail: touch.kind === null ? "" : lowerFirst(c.outcome ?? ""),
      notes: "",
      by: c.staff_role || null,
      responded: RESPONSE_OUTCOMES.includes(outcome),
      real: touch.real,
      activityId: null,
    };
    const list = exportHistory.get(c.constituent_id);
    if (list) list.push(entry);
    else exportHistory.set(c.constituent_id, [entry]);
  });

  const toolHistory = new Map<string, HistoryEntry[]>();
  const lastActivity = new Map<string, Activity>();
  const activitiesOf = new Map<string, Activity[]>();
  // "Back to the list": a card moved by hand to the first step starts a fresh round. Contacts and gifts
  // from before that move stay in the history but no longer decide the column.
  const freshFrom = new Map<string, { index: number; date: IsoDate }>();
  for (const a of activities) {
    if (a.channel === null && a.step === steps[0]) freshFrom.set(a.constituent_id, { index: toolHistory.get(a.constituent_id)?.length ?? 0, date: a.date });
    const list = toolHistory.get(a.constituent_id);
    if (list) list.push(entryFromActivity(a));
    else toolHistory.set(a.constituent_id, [entryFromActivity(a)]);
    lastActivity.set(a.constituent_id, a); // activities are kept in the order they were logged
    activitiesOf.set(a.constituent_id, [...(activitiesOf.get(a.constituent_id) ?? []), a]);
  }

  const progress = new Map<string, Progress>();
  const ids = new Set<string>([...toolHistory.keys(), ...exportHistory.keys()]);
  for (const id of ids) {
    const donor = donorById.get(id);
    if (!donor) continue;
    const tool = toolHistory.get(id) ?? [];
    const fromExport = (exportHistory.get(id) ?? []).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const recentExport = fromExport.filter((e) => e.kind !== null && e.date > followStart);
    const quietExport = recentExport.filter((e) => e.real && e.date >= quietStart);
    if (tool.length === 0 && (recentExport.length === 0 || donor.do_not_solicit)) continue;

    // Contacts that count towards "gave after we reached out": only those in the current round.
    // A round starts afresh when staff put the card back on the list, or six months after a gift.
    const fresh = freshFrom.get(id) ?? null;
    const inRound = [...recentExport.filter((e) => fresh === null || e.date > fresh.date), ...tool.slice(fresh === null ? 0 : fresh.index + 1).filter((e) => e.kind !== null)];
    const giftsOf = (list: HistoryEntry[]) => {
      const first = list.reduce<IsoDate | null>((f, e) => (f === null || e.date < f ? e.date : f), null);
      return first === null ? [] : (giftsById.get(id) ?? []).filter((g) => g.date > first && (fresh === null || g.date > fresh.date));
    };
    let contacts = inRound;
    let giftsAfter = giftsOf(contacts);
    let lastGift = giftsAfter[giftsAfter.length - 1] ?? null;
    const lastTool = lastActivity.get(id);

    // A gift is celebrated for a while, then the donor is a possible donor again: the card leaves
    // Donated or Thanked by itself, and the old gift no longer pulls a later contact back there.
    let expiredOn: IsoDate | null = null;
    if (lastGift !== null && daysBetween(lastGift.date, asOf) > DONATED_STAYS_DAYS) {
      expiredOn = lastGift.date;
      contacts = inRound.filter((e) => e.date > lastGift!.date);
      giftsAfter = giftsOf(contacts);
      lastGift = giftsAfter[giftsAfter.length - 1] ?? null;
      const stillActive = lastTool !== undefined && lastTool.date > expiredOn && !isDonatedStep(lastTool.step);
      if (contacts.length === 0 && !stillActive) continue; // nothing since the gift: back on the lists, history kept
    }
    const given = giftsAfter.reduce((total, g) => total + g.amount, 0);

    // The gift that put the card here has been thanked when the export marks it acknowledged or holds a
    // thank-you card dated on or after it, or when a thank-you or a contact was logged here on or after it.
    const thankedInExport = lastGift !== null && (lastGift.acknowledged || fromExport.some((e) => e.kind === null && e.date >= lastGift!.date));
    const giftThanked =
      lastGift !== null && (thankedInExport || (activitiesOf.get(id) ?? []).some((a) => a.date >= lastGift!.date && (a.channel !== null || a.step === STEP_THANKED)));

    let step: string;
    if (lastTool && (expiredOn === null || lastTool.date > expiredOn)) {
      // A card moved by hand after the gift, or marked as thanked, stays where staff put it.
      const keeps = lastGift !== null && lastTool.date >= lastGift.date && (lastTool.channel === null || lastTool.step === STEP_THANKED);
      step = steps.includes(lastTool.step) ? lastTool.step : steps[0];
      if (lastGift !== null && !keeps) step = STEP_DONATED;
      // Without a gift in this round a logged contact cannot put anyone in Donated or Thanked. A card staff
      // dragged there stays: they know of a gift the file does not hold yet.
      // A gift since the last import counts too: the file has it, even if no contact came before it.
      const knownGift = newGiftDate.get(id);
      if (lastGift === null && isDonatedStep(step) && lastTool.channel !== null && !(knownGift !== undefined && knownGift <= lastTool.date)) step = steps[0];
    } else if (lastGift !== null) {
      step = STEP_DONATED;
    } else if (quietExport.length > 0) {
      step = quietExport.some((e) => e.responded) ? STEP_RESPONDED : STEP_CONTACTED;
    } else {
      continue; // contacted a while ago and nothing since: back on the lists, with the history kept
    }

    const history = [...fromExport, ...tool].reverse(); // newest first; the tool's entries are the most recent
    history.sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : 0));
    const touches: TouchKind[] = [];
    for (const e of contacts) if (e.kind && !touches.includes(e.kind)) touches.push(e.kind);

    progress.set(id, {
      step,
      history,
      touches,
      lastActivityDate: history[0]?.date ?? null,
      givenSinceContact: isDonatedStep(step) ? given : 0,
      giftCount: giftsAfter.length,
      lastGift,
      giftThanked,
      hasToolActivity: tool.length > 0,
    });
  }

  // Yearly value for donors the formula did not score (they have already given this year).
  let stats: ReturnType<typeof giftStatsByDonor> | null = null;
  const yearlyValueOf = (id: string): number | null => {
    const ranked = rankedById.get(id);
    if (ranked) return ranked.yearlyValue;
    stats ??= giftStatsByDonor(data.gifts, asOf);
    const s = stats.get(id);
    if (!s) return null;
    return Math.round(yearlyValue(s, asOf, donorById.get(id)?.monthly_amount ?? null));
  };

  const pastContacts = new Map<string, HistoryEntry[]>();
  for (const id of ids) {
    if (progress.has(id)) continue;
    // Keeps what staff logged here too, so a donor who has gone back to the list still shows their history.
    const entries = [...(exportHistory.get(id) ?? []), ...(toolHistory.get(id) ?? [])];
    pastContacts.set(id, entries.sort((x, y) => (x.date > y.date ? -1 : x.date < y.date ? 1 : 0)));
  }

  return { donorById, progress, pastContacts, rankedById, yearlyValueOf, source };
}

// ----------------------------------------------------------------------- cards

function cardInProgress(model: BoardModel, id: string, p: Progress): BoardCard | null {
  const donor = model.donorById.get(id);
  if (!donor) return null;
  const asOf = model.source.settings.asOf;
  const ranked = model.rankedById.get(id) ?? null;
  const donated = isDonatedStep(p.step);
  let overdue: Overdue | null = null;
  // No timer once the gift is thanked. Otherwise days since the gift, or since staff last did something with the
  // card here (a move by hand counts), whichever is later. A card the tool put in Donated by itself counts from the gift.
  const lastHere = p.history.find((e) => e.source === "tool")?.date ?? null;
  const thankFrom = p.giftThanked ? undefined : p.lastGift && lastHere && lastHere > p.lastGift.date ? lastHere : p.lastGift?.date;
  if (p.step === STEP_DONATED && thankFrom) overdue = overdueOf(daysBetween(thankFrom, asOf), 3, 21, "for a thank-you");
  else if (!donated && p.lastActivityDate) overdue = overdueOf(daysBetween(p.lastActivityDate, asOf), 7, 30, "for a follow-up");
  // The newest entry that says something about the donor, not a thank-you card from the export.
  const latest = p.history.find((e) => e.source === "tool" || e.kind !== null) ?? null;

  let statusLine = latest ? statusLineFor(latest, asOf) : "";
  if (donated && p.lastGift) {
    statusLine =
      p.giftCount === 1
        ? `Gave ${dollars(p.givenSinceContact)} on ${dayMonth(p.lastGift.date, asOf)}`
        : `Gave ${dollars(p.givenSinceContact)} in ${p.giftCount} gifts, the last on ${dayMonth(p.lastGift.date, asOf)}`;
  }

  return {
    key: id,
    constituentId: id,
    name: nameOf(donor.display_name, id),
    type: donor.constituent_type,
    ...ownerOf(model, id),
    step: p.step,
    rank: null,
    ranked,
    yearlyValue: model.yearlyValueOf(id),
    chance: donated ? null : (ranked?.chance ?? null),
    expectedValue: donated ? null : (ranked?.expectedValue ?? null),
    statusLine,
    touches: p.touches,
    checkStatus: ranked?.checkStatus ?? false,
    history: p.history,
    lastActivityDate: p.lastActivityDate,
    givenSinceContact: p.givenSinceContact,
    labels: model.source.labels?.[id] ?? [],
    hasPhone: donor.has_phone,
    hasEmail: donor.has_email,
    ...contactOf(donor, ranked),
    bigGift: false,
    overdue,
  };
}

function cardFromRanked(model: BoardModel, r: RankedDonor, rank: number | null, step: string): BoardCard {
  const donor = model.donorById.get(r.constituent_id);
  const p = model.progress.get(r.constituent_id);
  return {
    key: r.constituent_id,
    constituentId: r.constituent_id,
    name: nameOf(r.display_name, r.constituent_id),
    type: r.constituent_type,
    ...ownerOf(model, r.constituent_id),
    step,
    rank,
    ranked: r,
    yearlyValue: r.yearlyValue,
    chance: r.chance,
    expectedValue: r.expectedValue,
    statusLine: r.reason,
    touches: [],
    checkStatus: r.checkStatus,
    history: p?.history ?? model.pastContacts.get(r.constituent_id) ?? [],
    lastActivityDate: p?.lastActivityDate ?? r.lastContactDate,
    givenSinceContact: 0,
    labels: model.source.labels?.[r.constituent_id] ?? [],
    hasPhone: donor?.has_phone ?? null,
    hasEmail: donor?.has_email ?? null,
    ...contactOf(donor, r),
    bigGift: false,
    overdue: null,
  };
}

export { isDirectors };

/** Who a donor is assigned to: the tool's assignment when there is one, otherwise the export's. Never changes
 *  who is on the board: the Director's donors are left off by the export's value alone. */
function ownerOf(model: Pick<BoardModel, "donorById" | "source">, id: string): Pick<BoardCard, "owner" | "exportOwner" | "ownerSetHere"> {
  const exportOwner = model.donorById.get(id)?.assigned_to || null;
  const assignments = model.source.assignments ?? {};
  if (!Object.prototype.hasOwnProperty.call(assignments, id)) return { owner: exportOwner, exportOwner, ownerSetHere: false };
  const owner = assignments[id] || null;
  return { owner, exportOwner, ownerSetHere: owner !== exportOwner };
}

/** The "Assigned to" filter's value for "nobody". */
export const NOBODY = "unassigned";

/** Phone and email from the donor file (read in the browser) or from the back end's rows, whichever has them. */
function contactOf(donor: Donor | undefined, ranked: RankedDonor | null) {
  return {
    phone: donor?.phone || ranked?.phone || null,
    email: donor?.email || ranked?.email || null,
  };
}

/** Is this donor the Director's (assigned to the Director of Development, or a foundation)? Then they are not on the board. */
function directorsById(model: Pick<BoardModel, "donorById">, id: string, type?: ConstituentType): boolean {
  const donor = model.donorById.get(id);
  return donor ? isDirectors(donor) : type === "Foundation";
}

/**
 * The call list, in the order to call: every scored donor, highest priority first, no cap. Donors who are
 * here only because a thank-you is due are not on it, and neither are the Director's donors.
 * With order "expected_value" the same donors are ordered by expected dollars, highest first (ties: priority,
 * yearly value, donor ID), as sortDonors does.
 */
export function callList(model: Pick<BoardModel, "donorById">, lists: Pick<CallLists, "all">, order: ListOrder = "priority"): RankedDonor[] {
  const list = lists.all
    .filter((r) => !directorsById(model, r.constituent_id, r.constituent_type))
    .sort((a, b) => b.priority - a.priority || a.rank - b.rank);
  const ordered = order === "expected_value" ? sortDonors(list, "expected_value") : list;
  // A promise whose follow-up date has come goes first, whatever the order: they said they would give.
  return [...ordered.filter((r) => r.promiseDue), ...ordered.filter((r) => !r.promiseDue)];
}

/** A promise whose follow-up date has come takes the donor back to the top of To contact, unless staff have logged
 *  something since the promise or the donor has given. */
function promiseBack(model: BoardModel, id: string, p: Progress): boolean {
  const r = model.rankedById.get(id);
  if (!r?.promiseDue || isDonatedStep(p.step)) return false;
  const since = r.promisedOn ?? "";
  return !p.history.some((e) => e.source === "tool" && e.date > since);
}

/** Has this donor left the first column? */
const inProgress = (model: BoardModel, id: string) => {
  const p = model.progress.get(id);
  return p !== undefined && p.step !== model.source.settings.steps[0] && !promiseBack(model, id, p);
};

/** How many are still waiting in the first column, and how many have left it (reached, answered or gave). */
export function waitingCount(model: BoardModel, owner = "all"): { waiting: number; reached: number } {
  const mine = (id: string) => owner === "all" || (ownerOf(model, id).owner ?? NOBODY) === owner;
  const fresh = newGiftsWaiting(model);
  const waiting = callList(model, model.source.lists).filter((r) => !inProgress(model, r.constituent_id) && !fresh.has(r.constituent_id) && mine(r.constituent_id)).length;
  const reached = [...model.progress.keys()].filter((id) => inProgress(model, id) && !directorsById(model, id) && mine(id)).length;
  return { waiting, reached };
}

function matches(card: BoardCard, filters: BoardFilters, asOf: IsoDate): boolean {
  const query = filters.query.trim().toLowerCase();
  if (query && !card.name.toLowerCase().includes(query) && !card.constituentId.toLowerCase().includes(query)) return false;
  if (filters.reason !== "all") {
    const r = card.ranked;
    if (!r) return false;
    const has = (text: string) => r.factors.some((f) => f.label.includes(text));
    if (filters.reason === "card_failed" && r.situation !== "card_failed") return false;
    if (filters.reason === "lapsed" && r.situation !== "lapsed_two_years" && r.situation !== "lapsed_one_year" && r.situation !== "lapsed_longer") return false;
    if (filters.reason === "new" && r.situation !== "first_gift_this_season") return false;
    if (filters.reason === "volunteer" && !has("Volunteered")) return false;
    if (filters.reason === "pledge" && !has("will give at year end")) return false;
  }
  if (filters.label !== "all" && !card.labels.includes(filters.label)) return false;
  if (filters.owner === NOBODY && card.owner) return false;
  if (filters.owner !== "all" && filters.owner !== NOBODY && card.owner !== filters.owner) return false;
  if (filters.lastActivity !== "any") {
    const days = card.lastActivityDate === null ? null : daysBetween(card.lastActivityDate, asOf);
    if (filters.lastActivity === "never") return days === null;
    if (days === null) return false;
    if (filters.lastActivity === "week") return days <= 7;
    if (filters.lastActivity === "month") return days <= 30;
    return days > 30;
  }
  return true;
}

function totalsOf(cards: BoardCard[]): ColumnTotals {
  const totals: ColumnTotals = { yearlyValue: 0, expectedValue: 0, givenSinceContact: 0 };
  for (const c of cards) {
    totals.yearlyValue += c.yearlyValue ?? 0;
    totals.expectedValue += c.expectedValue ?? 0;
    totals.givenSinceContact += c.givenSinceContact;
  }
  return totals;
}

/** The columns, left to right, with the filters applied. The first column is the whole call list, uncapped. */
export function buildColumns(model: BoardModel, filters: BoardFilters): BoardColumn[] {
  const { lists, settings } = model.source;
  const steps = settings.steps;
  const first = steps[0];
  const byStep = new Map<string, BoardCard[]>(steps.map((s) => [s, []]));

  // First column: the call list, highest priority first (or most expected dollars first, when chosen in Settings),
  // minus anyone already in progress. Ranked 1, 2, 3... as shown.
  const order: ListOrder = settings.orderBy === "expected_value" ? "expected_value" : "priority";
  // New gifts since the last import, not yet thanked: in Donated, whether or not the donor was ever contacted.
  const fresh = newGiftsWaiting(model);
  const seen = new Set<string>();
  let rank = 0;
  for (const r of callList(model, lists, order)) {
    if (inProgress(model, r.constituent_id) || fresh.has(r.constituent_id)) continue;
    rank += 1;
    const card = cardFromRanked(model, r, rank, first);
    if (order === "expected_value") card.orderedBy = order;
    byStep.get(first)!.push(card);
    seen.add(r.constituent_id);
  }

  // Every other column: donors in progress, most recent activity first.
  const moving: BoardCard[] = [];
  for (const [id, p] of model.progress) {
    if (seen.has(id) || directorsById(model, id)) continue;
    if (p.step === first && !p.hasToolActivity) continue;
    const card = cardInProgress(model, id, p);
    if (card) moving.push(card);
  }
  moving.sort((a, b) => {
    const left = a.lastActivityDate ?? "";
    const right = b.lastActivityDate ?? "";
    return left > right ? -1 : left < right ? 1 : a.name.localeCompare(b.name);
  });
  for (const card of moving) {
    if (fresh.has(card.key)) continue;
    (byStep.get(card.step) ?? byStep.get(first)!).push(card);
    seen.add(card.key);
  }

  // Waiting on a promise from the export's contact log, with nothing in progress here: in Responded until the follow-up date.
  const responded = byStep.get(STEP_RESPONDED);
  for (const w of lists.waiting ?? []) {
    if (!responded || seen.has(w.constituent_id) || fresh.has(w.constituent_id) || directorsById(model, w.constituent_id, w.constituent_type)) continue;
    const card = waitingCard(model, w);
    if (card) {
      responded.push(card);
      seen.add(card.key);
    }
  }

  const donated = byStep.get(STEP_DONATED);
  if (donated) {
    const min = settings.bigGiftAmount ?? DEFAULT_SETTINGS.bigGiftAmount!;
    for (const card of donated) {
      card.bigGift = card.givenSinceContact >= min;
      card.awaitingThanks = !(model.progress.get(card.key)?.giftThanked ?? false);
    }
    // New gifts first, largest first, each tagged with the gift (and a CEO thank-you call when it is big).
    const newCards: BoardCard[] = [];
    for (const g of fresh.values()) {
      const card = newGiftCard(model, g, moving.find((c) => c.key === g.constituent_id) ?? null);
      if (card) newCards.push(card);
    }
    newCards.sort((a, b) => (b.newGift?.amount ?? 0) - (a.newGift?.amount ?? 0));
    // Then big gifts after a contact, largest first, for a thank-you call from the CEO. Everyone else keeps their order.
    const big = donated.filter((c) => c.bigGift).sort((a, b) => b.givenSinceContact - a.givenSinceContact);
    byStep.set(STEP_DONATED, [...newCards, ...big, ...donated.filter((c) => !c.bigGift)]);
  }

  // What each card says about a promise: logged here, waiting on the back end, or due.
  for (const cards of byStep.values()) for (const card of cards) card.promise = isDonatedStep(card.step) ? null : promiseOf(model, card.key);

  return steps.map((step) => {
    const cards = (byStep.get(step) ?? []).filter((c) => matches(c, filters, settings.asOf));
    return { step, cards, totals: totalsOf(cards), ...(step === first ? { order } : {}) };
  });
}

/** The latest activity logged here for each donor. */
function latestActivities(model: BoardModel): Map<string, Activity> {
  const latest = new Map<string, Activity>();
  for (const a of model.source.activities) latest.set(a.constituent_id, a); // kept in the order they were logged
  return latest;
}

/**
 * The open promise on a card, if any. From the back end once it has ranked again (due, or waiting on lists.waiting);
 * until then, a "Will give later" just logged here (the donor's latest activity) shows straight away.
 */
export function promiseOf(model: BoardModel, id: string): CardPromise | null {
  const r = model.rankedById.get(id);
  if (r?.promiseDue && r.promisedOn) return { promisedOn: r.promisedOn, followUpOn: r.followUpOn ?? r.promisedOn, due: true };
  const w = (model.source.lists.waiting ?? []).find((x) => x.constituent_id === id);
  if (w) return { promisedOn: w.promisedOn, followUpOn: w.followUpOn, due: false };
  const a = (model.latestActivity ??= latestActivities(model)).get(id);
  if (a?.result === "promised") return { promisedOn: a.date, followUpOn: a.follow_up_on || addDays(a.date, 30), due: false };
  return null;
}

/**
 * New-gift donors still to be thanked, by donor ID. A gift is thanked when the back end says so, or when the card was
 * marked "Donated, thanked" here (moved there, or a one-click "Spoke" on a Donated card) on or after the gift.
 */
export function newGiftsWaiting(model: BoardModel): Map<string, NewGiftDonor> {
  const out = new Map<string, NewGiftDonor>();
  const thankedOn = new Map<string, IsoDate>();
  for (const a of model.source.activities)
    if (a.step === STEP_THANKED && (thankedOn.get(a.constituent_id) ?? "") < a.date) thankedOn.set(a.constituent_id, a.date);
  for (const g of model.source.newGiftDonors ?? []) {
    if (g.thanked || out.has(g.constituent_id)) continue;
    if ((thankedOn.get(g.constituent_id) ?? "") >= g.giftDate) continue;
    if (directorsById(model, g.constituent_id, g.constituent_type)) continue;
    out.set(g.constituent_id, g);
  }
  return out;
}

/** A card in Donated for a new gift. Keeps what the board knows of the donor (history, contacts) when it has a card. */
function newGiftCard(model: BoardModel, g: NewGiftDonor, known: BoardCard | null): BoardCard | null {
  const id = g.constituent_id;
  const asOf = model.source.settings.asOf;
  const ranked = model.rankedById.get(id) ?? null;
  const donor = model.donorById.get(id);
  const p = model.progress.get(id);
  const base: BoardCard = known ?? {
    key: id,
    constituentId: id,
    name: nameOf(donor?.display_name ?? g.display_name, id),
    type: donor?.constituent_type ?? g.constituent_type,
    ...ownerOf(model, id),
    step: STEP_DONATED,
    rank: null,
    ranked,
    yearlyValue: model.yearlyValueOf(id),
    chance: null,
    expectedValue: null,
    statusLine: "",
    touches: p?.touches ?? [],
    checkStatus: ranked?.checkStatus ?? false,
    history: p?.history ?? model.pastContacts.get(id) ?? [],
    lastActivityDate: p?.lastActivityDate ?? g.giftDate,
    givenSinceContact: 0,
    labels: model.source.labels?.[id] ?? [],
    hasPhone: donor?.has_phone ?? g.hasPhone,
    hasEmail: donor?.has_email ?? g.hasEmail,
    phone: donor?.phone || g.phone || ranked?.phone || null,
    email: donor?.email || g.email || ranked?.email || null,
    bigGift: false,
    overdue: null,
  };
  const days = daysBetween(g.giftDate, asOf);
  return {
    ...base,
    step: STEP_DONATED,
    rank: null,
    chance: null,
    expectedValue: null,
    givenSinceContact: Math.max(base.givenSinceContact, g.givenSince),
    statusLine: g.giftCount === 1 ? `New gift of ${dollars(g.givenSince)} on ${dayMonth(g.giftDate, asOf)}` : `${g.giftCount} new gifts, ${dollars(g.givenSince)} in all, the last on ${dayMonth(g.giftDate, asOf)}`,
    bigGift: g.bigGift,
    newGift: { amount: g.givenSince, date: g.giftDate, count: g.giftCount, forCeo: g.bigGift },
    awaitingThanks: true,
    overdue: overdueOf(days, 3, 21, "for a thank-you"),
  };
}

/** A card in Responded for a donor waiting on a promise the export recorded. */
function waitingCard(model: BoardModel, w: WaitingOnPromise): BoardCard | null {
  const id = w.constituent_id;
  const donor = model.donorById.get(id);
  const ranked = model.rankedById.get(id) ?? null;
  const history = model.pastContacts.get(id) ?? [];
  return {
    key: id,
    constituentId: id,
    name: nameOf(donor?.display_name ?? w.display_name, id),
    type: donor?.constituent_type ?? w.constituent_type,
    ...ownerOf(model, id),
    step: STEP_RESPONDED,
    rank: null,
    ranked,
    yearlyValue: model.yearlyValueOf(id),
    chance: ranked?.chance ?? null,
    expectedValue: ranked?.expectedValue ?? null,
    statusLine: w.text,
    touches: [],
    checkStatus: ranked?.checkStatus ?? false,
    history,
    lastActivityDate: history[0]?.date ?? w.promisedOn,
    givenSinceContact: 0,
    labels: model.source.labels?.[id] ?? [],
    hasPhone: donor?.has_phone ?? null,
    hasEmail: donor?.has_email ?? null,
    ...contactOf(donor, ranked),
    bigGift: false,
    overdue: null,
  };
}

/** The "Assigned to" choices: each assignee of a donor on the board, A to Z, with how many donors they have,
 *  and how many are assigned to nobody. Counted over the whole board, before any filter. */
export function assigneesOf(model: BoardModel): { names: { name: string; count: number }[]; nobody: number } {
  const counts = new Map<string, number>();
  let nobody = 0;
  for (const column of buildColumns(model, NO_FILTERS))
    for (const card of column.cards) {
      if (card.owner) counts.set(card.owner, (counts.get(card.owner) ?? 0) + 1);
      else nobody += 1;
    }
  const names = [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  return { names, nobody };
}

/** Owners to offer in the Owner filter, most donors first. */
export function ownersOf(data: DonorData): string[] {
  const counts = new Map<string, number>();
  for (const d of data.donors) if (d.assigned_to) counts.set(d.assigned_to, (counts.get(d.assigned_to) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}

export const TYPE_LABEL: Record<ConstituentType, string> = {
  Individual: "Individual",
  Household: "Household",
  Business: "Business",
  "Faith or civic group": "Faith or civic group",
  Foundation: "Foundation",
  Other: "Other",
};

// ------------------------------------------------------------- why this rank

export interface ScorePart {
  label: string;
  /** 0 to 100, for the bar. */
  value: number;
  /** "92 of 100", "70%", "+15%". */
  text: string;
  /** One plain sentence on what it means for this donor. */
  note: string;
}

export interface ScoreBreakdown {
  score: number;
  /** "Size x Urgency x Extras", in the formula's own words. */
  formula: string;
  parts: ScorePart[];
}

const SITUATION: Record<string, string> = {
  card_failed: "Their monthly card failed, so a quick call can save the gift.",
  lapsed_two_years: "Gave the last two years and nothing yet this year.",
  lapsed_one_year: "Gave last year only and nothing yet this year.",
  first_gift_this_season: "First gift this season. A warm welcome keeps new donors.",
};

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** The pieces behind a donor's rank, in the order the formula uses them. */
export function scoreBreakdown(r: RankedDonor): ScoreBreakdown {
  // The Python back end sends two values; the built-in formula sends size, urgency and boosts.
  if (r.likelihood !== undefined && r.size !== undefined) {
    const parts: ScorePart[] = [
      { label: "Giving signals", value: clamp(r.likelihood), text: `${clamp(r.likelihood)} of 100`, note: "Signs they will give: their giving habit, the timing, and how close they are to the food bank. A score, not a percentage." },
      { label: "Gift size", value: clamp(r.size), text: `${clamp(r.size)} of 100`, note: "How much could they give? Their past gifts in dollars ($25 = 0, $1,000 = 49, $50,000 = 100), plus signs they could give more." },
    ];
    for (const c of Object.values(r.categories ?? {})) {
      if (c.score !== null) parts.push({ label: c.label, value: clamp(c.score), text: `${clamp(c.score)} of 100`, note: c.items.filter((i) => i.score !== null).map((i) => i.label).slice(0, 3).join(", ") });
    }
    return { score: Math.round(r.priority), formula: "Giving signals \u00d7 Gift size", parts };
  }
  const size = clamp(r.sizeAmongSimilar);
  const urgency = clamp(r.riskWeight * 100);
  const cap = Math.round(r.capacityBoost * 100);
  const con = Math.round(r.connectionBoost * 100);
  return {
    score: Math.round(r.priority),
    formula: "Giving size \u00d7 Urgency, plus extras",
    parts: [
      { label: "Giving size", value: size, text: `${size} of 100`, note: size >= 100 ? "Among the highest of similar donors." : `Gives more than ${Math.min(size, 99)}% of similar donors.` },
      { label: "Urgency", value: urgency, text: `${urgency}%`, note: SITUATION[r.situation] ?? "" },
      { label: "Capacity", value: clamp(cap * 2), text: cap > 0 ? `+${cap}%` : "none", note: cap > 0 ? "Signs they could give more." : "No sign of extra capacity on file." },
      { label: "Connection", value: clamp(con * 2), text: con > 0 ? `+${con}%` : "none", note: con > 0 ? "Tours, volunteering, events or a good conversation." : "No recent connection on file." },
    ],
  };
}
