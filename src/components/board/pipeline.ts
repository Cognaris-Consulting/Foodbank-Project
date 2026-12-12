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
  Chance,
  Channel,
  ConstituentType,
  Donor,
  DonorData,
  IsoDate,
  ListName,
  NextStep,
  RankedDonor,
  Settings,
  ThankItem,
} from "@/types";
import { FOLLOW_UP_DAYS, dollars } from "@/lib/logic";
import { addDays, daysBetween } from "@/lib/logic/dates";
import { giftStatsByDonor, yearlyValue } from "@/lib/logic/profile";
import { REAL_CONTACT_TYPES } from "@/lib/logic/settings";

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

/** What to do next. The first three come from the logic; the last two only appear after a contact. */
export type NextAction = NextStep | "thank" | "done";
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
  /** A call, meeting or tour: the contacts that start the formula's quiet period. */
  real: boolean;
  activityId: string | null;
}

export interface BoardCard {
  /** Unique on the board. The donor ID, or "thank:<gift id>" on the Thank first list. */
  key: string;
  constituentId: string;
  name: string;
  type: ConstituentType;
  owner: string | null;
  step: string;
  /** Rank on the list in view. null once the donor has left the first column. */
  rank: number | null;
  ranked: RankedDonor | null;
  thank: ThankItem | null;
  yearlyValue: number | null;
  chance: Chance | null;
  expectedValue: number;
  statusLine: string;
  touches: TouchKind[];
  nextAction: NextAction;
  checkStatus: boolean;
  history: HistoryEntry[];
  lastActivityDate: IsoDate | null;
  /** Dollars given after the first contact. Only set in Donated and Thanked. */
  givenSinceContact: number;
  /** Labels staff put on this donor, such as "Board contact". */
  labels: string[];
  hasPhone: boolean | null;
  hasEmail: boolean | null;
  /** Set when the card has sat too long: no follow-up, or no thank-you. */
  overdue: Overdue | null;
}

export interface ColumnTotals {
  yearlyValue: number;
  expectedValue: number;
  givenSinceContact: number;
  /** Thank first: dollars waiting for a thank-you. */
  giftsToThank: number;
}

export interface BoardColumn {
  step: string;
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
export const DONATED_STAYS_DAYS = 60;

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

export const NEXT_LABEL: Record<NextAction, string> = {
  call: "Next: call",
  email: "Next: email",
  card: "Next: mail a card",
  thank: "Next: thank",
  done: "Done",
};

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

const RESULT_DETAIL: Record<CallResult, string> = { no_answer: "no answer", left_voicemail: "left voicemail", spoke: "" };

function entryFromActivity(a: Activity): HistoryEntry {
  let verb = `Moved to ${a.step}`;
  let detail = "";
  if (a.channel === "called") {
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
    responded: a.result === "spoke",
    real: a.channel === "called",
    activityId: a.id,
  };
}

/** "Called 2 days ago · left voicemail" */
export function statusLineFor(entry: HistoryEntry, asOf: IsoDate): string {
  const extra = entry.detail || entry.notes.split("\n")[0].trim();
  return `${entry.verb} ${whenLabel(entry.date, asOf)}${extra ? ` · ${extra}` : ""}`;
}

// ------------------------------------------------------------------- next step

/**
 * The suggested next step, from what was already tried: emailed, so call next;
 * called with no answer, so send a card. Never suggests a way the donor cannot be reached.
 */
export function suggestNext(
  last: Pick<HistoryEntry, "kind" | "detail" | "responded"> | null,
  reach: { hasPhone: boolean | null; hasEmail: boolean | null },
  fallback: NextStep,
): NextAction {
  if (!last || last.kind === null) return fallback;
  if (last.responded) return last.detail === "asked for a tour" && reach.hasPhone !== false ? "call" : "thank";
  if (last.kind === "called") return "card";
  if (last.kind === "emailed") return reach.hasPhone === true ? "call" : "card";
  if (last.kind === "mailed") return reach.hasEmail === true ? "email" : reach.hasPhone === true ? "call" : "card";
  return "thank";
}

/** One short sentence for the pop-up: why this is the suggested next step. */
export function nextReason(last: Pick<HistoryEntry, "kind" | "detail" | "responded"> | null, next: NextAction): string {
  if (next === "done") return "They gave and have been thanked. Nothing more to do until they come back onto the list.";
  if (!last || last.kind === null) {
    if (next === "call") return "A phone number is on file, so start with a call.";
    if (next === "email") return "No phone on file, so start with an email.";
    return "No phone or email on file, so send a card.";
  }
  if (last.responded) return next === "call" ? "They asked for a tour, so call to book it." : "They responded, so a thank-you keeps it warm.";
  if (last.kind === "called") return "The call did not get through, so a card is next.";
  if (last.kind === "emailed") return next === "call" ? "You emailed, so a call is next." : "You emailed and there is no phone on file, so send a card.";
  if (last.kind === "mailed") return next === "email" ? "A card went out, so follow up by email." : "A card went out, so follow up with a call.";
  return "Follow up while the conversation is fresh.";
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
  lastGift: { date: IsoDate; amount: number } | null;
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
}

export interface BoardModel {
  donorById: Map<string, Donor>;
  progress: Map<string, Progress>;
  /** The export's contact log per donor, newest first, for donors with nothing in progress. */
  pastContacts: Map<string, HistoryEntry[]>;
  rankedById: Map<string, RankedDonor>;
  yearlyValueOf: (id: string) => number | null;
  source: BoardSource;
}

/** Step to move to after a contact. Never moves a card backwards. */
export function stepAfterContact(steps: string[], current: string, result: CallResult | null): string {
  const target = result === "spoke" ? STEP_RESPONDED : STEP_CONTACTED;
  const at = Math.max(0, steps.indexOf(current));
  const to = steps.indexOf(target);
  return to > at ? target : (steps[at] ?? target);
}

export function buildModel(source: BoardSource): BoardModel {
  const { data, everyone, settings, activities } = source;
  const asOf = settings.asOf;
  const steps = settings.steps;
  const donorById = new Map(data.donors.map((d) => [d.constituent_id, d]));
  const rankedById = new Map(everyone.map((r) => [r.constituent_id, r]));

  // Dollar gifts per donor, oldest first.
  const giftsById = new Map<string, { date: IsoDate; amount: number }[]>();
  for (const g of data.gifts) {
    // A monthly card charge would have arrived anyway, so it does not count as giving after a contact.
    if (g.amount <= 0 || g.kind === "in_kind" || g.kind === "recurring" || g.gift_date > asOf) continue;
    const list = giftsById.get(g.constituent_id);
    if (list) list.push({ date: g.gift_date, amount: g.amount });
    else giftsById.set(g.constituent_id, [{ date: g.gift_date, amount: g.amount }]);
  }
  for (const list of giftsById.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // The export's contact log, per donor. Thank-you cards are kept for the history only.
  const followStart = addDays(asOf, -FOLLOW_UP_DAYS);
  const quietStart = addDays(asOf, -settings.quietDays);
  const exportHistory = new Map<string, HistoryEntry[]>();
  data.contacts.forEach((c, index) => {
    if (c.date > asOf) return;
    const type = c.contact_type.toLowerCase();
    const known = EXPORT_VERB[type];
    const outcome = c.outcome.toLowerCase();
    const entry: HistoryEntry = {
      key: `export:${index}`,
      date: c.date,
      source: "export",
      kind: type === THANK_YOU_CARD ? null : (known?.kind ?? "met"),
      verb: type === THANK_YOU_CARD ? "Thank-you card sent" : (known?.verb ?? c.contact_type),
      detail: type === THANK_YOU_CARD ? "" : lowerFirst(c.outcome),
      notes: "",
      by: c.staff_role || null,
      responded: RESPONSE_OUTCOMES.includes(outcome),
      real: REAL_CONTACT_TYPES.includes(type),
      activityId: null,
    };
    const list = exportHistory.get(c.constituent_id);
    if (list) list.push(entry);
    else exportHistory.set(c.constituent_id, [entry]);
  });

  const toolHistory = new Map<string, HistoryEntry[]>();
  const lastActivity = new Map<string, Activity>();
  // "Back to the list": a card moved by hand to the first step starts a fresh round. Contacts and gifts
  // from before that move stay in the history but no longer decide the column.
  const freshFrom = new Map<string, { index: number; date: IsoDate }>();
  for (const a of activities) {
    if (a.channel === null && a.step === steps[0]) freshFrom.set(a.constituent_id, { index: toolHistory.get(a.constituent_id)?.length ?? 0, date: a.date });
    const list = toolHistory.get(a.constituent_id);
    if (list) list.push(entryFromActivity(a));
    else toolHistory.set(a.constituent_id, [entryFromActivity(a)]);
    lastActivity.set(a.constituent_id, a); // activities are kept in the order they were logged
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
    // A round starts afresh when staff put the card back on the list, or 60 days after a gift.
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

    let step: string;
    if (lastTool && (expiredOn === null || lastTool.date > expiredOn)) {
      // A card moved by hand after the gift, or marked as thanked, stays where staff put it.
      const keeps = lastGift !== null && lastTool.date >= lastGift.date && (lastTool.channel === null || lastTool.step === STEP_THANKED);
      step = steps.includes(lastTool.step) ? lastTool.step : steps[0];
      if (lastGift !== null && !keeps) step = STEP_DONATED;
      // Without a gift in this round nobody can be in Donated or Thanked.
      if (lastGift === null && isDonatedStep(step)) step = steps[0];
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
  if (p.step === STEP_DONATED && p.lastGift) overdue = overdueOf(daysBetween(p.lastGift.date, asOf), 3, 21, "for a thank-you");
  else if (!donated && p.lastActivityDate) overdue = overdueOf(daysBetween(p.lastActivityDate, asOf), 7, 30, "for a follow-up");
  // The newest entry that says something about the donor, not a thank-you card from the export.
  const latest = p.history.find((e) => e.source === "tool" || e.kind !== null) ?? null;
  const latestContact = p.history.find((e) => e.kind !== null) ?? null;
  const reach = { hasPhone: donor.has_phone, hasEmail: donor.has_email };
  const fallback: NextStep = ranked?.nextStep ?? (donor.has_phone === true ? "call" : donor.has_email === true ? "email" : "card");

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
    name: donor.display_name,
    type: donor.constituent_type,
    owner: donor.assigned_to,
    step: p.step,
    rank: null,
    ranked,
    thank: null,
    yearlyValue: model.yearlyValueOf(id),
    chance: donated ? null : (ranked?.chance ?? null),
    expectedValue: donated ? 0 : (ranked?.expectedValue ?? 0),
    statusLine,
    touches: p.touches,
    nextAction: p.step === STEP_THANKED ? "done" : donated ? "thank" : suggestNext(latestContact, reach, fallback),
    checkStatus: ranked?.checkStatus ?? false,
    history: p.history,
    lastActivityDate: p.lastActivityDate,
    givenSinceContact: p.givenSinceContact,
    labels: model.source.labels?.[id] ?? [],
    hasPhone: donor.has_phone,
    hasEmail: donor.has_email,
    overdue,
  };
}

function cardFromRanked(model: BoardModel, r: RankedDonor, rank: number | null, step: string): BoardCard {
  const donor = model.donorById.get(r.constituent_id);
  const p = model.progress.get(r.constituent_id);
  return {
    key: r.constituent_id,
    constituentId: r.constituent_id,
    name: r.display_name,
    type: r.constituent_type,
    owner: donor?.assigned_to ?? null,
    step,
    rank,
    ranked: r,
    thank: null,
    yearlyValue: r.yearlyValue,
    chance: r.chance,
    expectedValue: r.expectedValue,
    statusLine: r.reason,
    touches: [],
    nextAction: r.nextStep,
    checkStatus: r.checkStatus,
    history: p?.history ?? model.pastContacts.get(r.constituent_id) ?? [],
    lastActivityDate: p?.lastActivityDate ?? r.lastContactDate,
    givenSinceContact: 0,
    labels: model.source.labels?.[r.constituent_id] ?? [],
    hasPhone: donor?.has_phone ?? null,
    hasEmail: donor?.has_email ?? null,
    overdue: null,
  };
}

function cardFromThank(model: BoardModel, t: ThankItem, step: string): BoardCard {
  const donor = model.donorById.get(t.constituent_id);
  return {
    key: `thank:${t.gift_id}`,
    constituentId: t.constituent_id,
    name: t.display_name,
    type: t.constituent_type,
    owner: donor?.assigned_to ?? null,
    step,
    rank: null,
    ranked: model.rankedById.get(t.constituent_id) ?? null,
    thank: t,
    yearlyValue: null,
    chance: null,
    expectedValue: 0,
    statusLine: t.reason,
    touches: [],
    nextAction: t.nextStep,
    checkStatus: false,
    history: model.progress.get(t.constituent_id)?.history ?? model.pastContacts.get(t.constituent_id) ?? [],
    lastActivityDate: null,
    givenSinceContact: 0,
    labels: model.source.labels?.[t.constituent_id] ?? [],
    hasPhone: donor?.has_phone ?? null,
    hasEmail: donor?.has_email ?? null,
    overdue: overdueOf(t.daysWaiting, 3, 21, "for a thank-you"),
  };
}

/** Has this donor left the first column? */
const inProgress = (model: BoardModel, id: string) => {
  const p = model.progress.get(id);
  return p !== undefined && p.step !== model.source.settings.steps[0];
};

/** How many are still waiting in the first column, per list. Shown on the list switch. */
export function waitingCounts(model: BoardModel): Record<ListName, number> {
  const { lists } = model.source;
  const waiting = (ids: string[]) => ids.filter((id) => !inProgress(model, id)).length;
  return {
    this_week: waiting(lists.thisWeek.map((r) => r.constituent_id)),
    thank_first: waiting(lists.thankFirst.map((t) => t.constituent_id)),
    for_director: waiting(lists.forDirector.map((r) => r.constituent_id)),
    gave_this_year: waiting((lists.gaveThisYear ?? []).map((r) => r.constituent_id)),
  };
}

function matches(card: BoardCard, filters: BoardFilters, asOf: IsoDate): boolean {
  const query = filters.query.trim().toLowerCase();
  if (query && !card.name.toLowerCase().includes(query) && !card.constituentId.toLowerCase().includes(query)) return false;
  if (filters.reason !== "all") {
    const r = card.ranked;
    if (!r) return false;
    const has = (text: string) => r.factors.some((f) => f.label.includes(text));
    if (filters.reason === "card_failed" && r.situation !== "card_failed") return false;
    if (filters.reason === "lapsed" && r.situation !== "lapsed_two_years" && r.situation !== "lapsed_one_year") return false;
    if (filters.reason === "new" && r.situation !== "first_gift_this_season") return false;
    if (filters.reason === "volunteer" && !has("Volunteered")) return false;
    if (filters.reason === "pledge" && !has("will give at year end")) return false;
  }
  if (filters.label !== "all" && !card.labels.includes(filters.label)) return false;
  if (filters.owner === "unassigned" && card.owner) return false;
  if (filters.owner !== "all" && filters.owner !== "unassigned" && card.owner !== filters.owner) return false;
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
  const totals: ColumnTotals = { yearlyValue: 0, expectedValue: 0, givenSinceContact: 0, giftsToThank: 0 };
  for (const c of cards) {
    totals.yearlyValue += c.yearlyValue ?? 0;
    totals.expectedValue += c.expectedValue;
    totals.givenSinceContact += c.givenSinceContact;
    totals.giftsToThank += c.thank?.amount ?? 0;
  }
  return totals;
}

/** The columns for one list, left to right, with the filters applied. */
export function buildColumns(model: BoardModel, list: ListName, filters: BoardFilters): BoardColumn[] {
  const { lists, settings } = model.source;
  const steps = settings.steps;
  const first = steps[0];
  const byStep = new Map<string, BoardCard[]>(steps.map((s) => [s, []]));

  // First column: the list in view, in the formula's order, minus anyone already in progress.
  const seen = new Set<string>();
  if (list === "thank_first") {
    for (const t of lists.thankFirst) {
      if (inProgress(model, t.constituent_id)) continue;
      byStep.get(first)!.push(cardFromThank(model, t, first));
      seen.add(t.constituent_id);
    }
  } else {
    const members = list === "this_week" ? lists.thisWeek : list === "for_director" ? lists.forDirector : (lists.gaveThisYear ?? []);
    for (const r of members) {
      if (inProgress(model, r.constituent_id)) continue;
      byStep.get(first)!.push(cardFromRanked(model, r, r.rank, first));
      seen.add(r.constituent_id);
    }
  }

  // Every other column: donors in progress, most recent activity first.
  const moving: BoardCard[] = [];
  for (const [id, p] of model.progress) {
    if (seen.has(id)) continue;
    if (p.step === first && !p.hasToolActivity) continue;
    const card = cardInProgress(model, id, p);
    if (card) moving.push(card);
  }
  moving.sort((a, b) => {
    const left = a.lastActivityDate ?? "";
    const right = b.lastActivityDate ?? "";
    return left > right ? -1 : left < right ? 1 : a.name.localeCompare(b.name);
  });
  for (const card of moving) (byStep.get(card.step) ?? byStep.get(first)!).push(card);

  return steps.map((step) => {
    const cards = (byStep.get(step) ?? []).filter((c) => matches(c, filters, settings.asOf));
    return { step, cards, totals: totalsOf(cards) };
  });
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
      { label: "Likelihood", value: clamp(r.likelihood), text: `${clamp(r.likelihood)} of 100`, note: "Will they give? Giving habit, timing and connection." },
      { label: "Size", value: clamp(r.size), text: `${clamp(r.size)} of 100`, note: "How much? Past giving and capacity." },
    ];
    for (const c of Object.values(r.categories ?? {})) {
      if (c.score !== null) parts.push({ label: c.label, value: clamp(c.score), text: `${clamp(c.score)} of 100`, note: c.items.filter((i) => i.score !== null).map((i) => i.label).slice(0, 3).join(", ") });
    }
    return { score: Math.round(r.priority), formula: "Likelihood \u00d7 Size", parts };
  }
  const size = clamp(r.sizeAmongSimilar);
  const urgency = clamp(r.riskWeight * 100);
  const cap = Math.round(r.capacityBoost * 100);
  const con = Math.round(r.connectionBoost * 100);
  return {
    score: Math.round(r.priority),
    formula: "Giving size \u00d7 Urgency, plus extras",
    parts: [
      { label: "Giving size", value: size, text: `${size} of 100`, note: `Gives more than ${size}% of similar donors.` },
      { label: "Urgency", value: urgency, text: `${urgency}%`, note: SITUATION[r.situation] ?? "" },
      { label: "Capacity", value: clamp(cap * 2), text: cap > 0 ? `+${cap}%` : "none", note: cap > 0 ? "Signs they could give more." : "No sign of extra capacity on file." },
      { label: "Connection", value: clamp(con * 2), text: con > 0 ? `+${con}%` : "none", note: con > 0 ? "Tours, volunteering, events or a good conversation." : "No recent connection on file." },
    ],
  };
}
