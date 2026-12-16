// Shared types: the contract between the data library (src/lib/data), the logic
// (src/lib/logic) and the screen. Rules are in docs/plan.md.
//
// Rows read from an export keep the export's column names (snake_case), so a real
// export drops in. Everything the tool works out itself is camelCase.

/** 'YYYY-MM-DD'. Compare as plain strings. */
export type IsoDate = string;

// ---------------------------------------------------------------- what we read

export type ConstituentType = "Individual" | "Household" | "Business" | "Faith or civic group" | "Foundation" | "Other";
/** The plan ranks a donor among "similar donors": people, or organizations. */
export type DonorKind = "person" | "organization";
export type MonthlyStatus = "Active" | "Ended by donor" | "Card failed";

/** One row of the donor file. Only these columns are kept; ZIP and the summary columns are dropped on read. */
export interface Donor {
  constituent_id: string;
  /** Shown on screen and in the two staff files. Never goes into the file for Claude. */
  display_name: string;
  constituent_type: ConstituentType;
  kind: DonorKind;
  /** null = the export did not say. Unknown never counts against a donor. */
  has_email: boolean | null;
  has_phone: boolean | null;
  /** true = do not ask for money. null (back end only) = the export left it blank: listed, with a warning to check. */
  do_not_solicit: boolean | null;
  /** From the export's solicit codes (back end only). "No phone calls" also clears the phone. */
  do_not_call?: boolean | null;
  do_not_email?: boolean | null;
  do_not_mail?: boolean | null;
  assigned_to: string | null;
  monthly_status: MonthlyStatus | null;
  monthly_amount: number | null;
  giving_society_fy26: string | null;
  volunteer_hours_last_12_mo: number | null;
  /** Event codes, e.g. ["24GALA", "26CLAY"]. */
  events_attended: string[];
  /** The number and address themselves, when the export has them (the event's sample has only the flags). Shown on screen only; never in the file for Claude. */
  phone?: string | null;
  email?: string | null;
}

/** pledge, write_off and refund come from the back end's reader only. None of the three is money received. */
export type GiftKind = "one_time" | "recurring" | "event" | "sponsorship" | "grant" | "in_kind" | "pledge" | "write_off" | "refund" | "other";

export interface Gift {
  gift_id: string;
  constituent_id: string;
  gift_date: IsoDate;
  /** Dollars. 0 for in-kind gifts: they count as engagement, not value. */
  amount: number;
  payment_method: string;
  /** The payment method sorted into a fixed set, e.g. "card", "stock" (back end only). */
  method?: string | null;
  /** false for a pledge, a write-off or an in-kind gift (back end only). Missing means it counts. */
  counts_as_money?: boolean;
  /** Not every export has these columns. */
  appeal_code?: string | null;
  fund?: string | null;
  /** The export's text, e.g. "In-kind food drive: 1578 lb". */
  gift_type: string;
  /** gift_type sorted into a fixed set. */
  kind: GiftKind;
  /** Pounds, for food drive gifts. */
  in_kind_pounds: number | null;
  acknowledged: boolean;
  acknowledged_on?: IsoDate | null;
}

export interface Contact {
  date: IsoDate;
  constituent_id: string;
  staff_role: string;
  contact_type: string;
  outcome: string;
  /** contact_type sorted into a fixed set: call, meeting, tour, email, mail, event or other (back end only). */
  contact_kind?: string | null;
  /** Did the contact reach the donor? null = the export did not say (back end only). */
  reached?: boolean | null;
}

export type HomeValueBand = "under_200k" | "200k_400k" | "400k_700k" | "700k_1m" | "1m_2m" | "2m_plus";
export type YearsInHomeBand = "under_3" | "3_9" | "10_19" | "20_plus";
export type FoundationAssetsBand = "under_1m" | "1m_10m" | "10m_100m" | "100m_plus";
export type FoundationGrantsBand = "under_50k" | "50k_250k" | "250k_1m" | "1m_plus";
export type MatchConfidence = "high" | "medium" | "low";

/** One row of the optional capacity file. null = unknown, which adds nothing. */
export interface CapacityRow {
  constituent_id: string;
  home_value_band: HomeValueBand | null;
  years_in_home_band: YearsInHomeBand | null;
  property_count: number | null;
  large_land: boolean | null;
  /** Ignore the four columns above unless this is high or medium. */
  match_confidence: MatchConfidence | null;
  foundation_assets_band: FoundationAssetsBand | null;
  foundation_grants_band: FoundationGrantsBand | null;
  capacity_file_date: IsoDate | null;
}

export type FileKind = "donors" | "gifts" | "contacts" | "appeals" | "capacity";

export interface FileReport {
  kind: FileKind | "unknown";
  fileName: string;
  rows: number;
  /** Rows left out because a needed value was missing or unreadable. */
  skipped: number;
  /** Columns that were in the file and not kept. */
  droppedColumns: string[];
  /** Which heading was read as which field, e.g. { gift_date: "Gift Date" } (back end only). */
  columns?: Record<string, string>;
  /** A one-file export: the donors were read from the gift rows too (back end only). */
  alsoDonors?: boolean;
}

/**
 * A table whose donor ID, gift date or gift amount column could not be recognised. The screen asks which
 * column is which and saves the answer with PUT /column-map. Back end only.
 */
export interface ColumnQuestion {
  fileName: string;
  /** Identifies this export's set of headings. Sent back with the answer. */
  signature: string;
  /** The file's own headings, in order. */
  headings: string[];
  /** The first few rows, as text, in the same order as the headings. */
  sampleRows: string[][];
  /** The fields that could not be found, e.g. ["gift_date", "amount"]. */
  missing: string[];
  /** Plain names for those fields, e.g. { amount: "Gift amount" }. */
  labels: Record<string, string>;
  /** The optional fields the back end offers beside the missing ones (gift tables). */
  optional?: string[];
  /** The back end's best guess for each field: { field: heading }. */
  guesses: Record<string, string>;
}

/** Everything read from the dropped files. */
export interface DonorData {
  donors: Donor[];
  gifts: Gift[];
  contacts: Contact[];
  capacity: CapacityRow[];
  /** The latest gift date in the files: a sensible default for the "as of" date. */
  latestGiftDate: IsoDate | null;
  files: FileReport[];
  /** Plain sentences to show the person who dropped the files. */
  warnings: string[];
  /** Words the reader did not know, by what they are: { gift_type: { "Cash Gift": 12 } }. Back end only. */
  unrecognised?: Record<string, Record<string, number>>;
  /** Tables it could not read without help. Back end only. */
  columnQuestions?: ColumnQuestion[];
}

// -------------------------------------------------------------------- settings

export type RiskSituation = "card_failed" | "lapsed_two_years" | "lapsed_one_year" | "first_gift_this_season";

/** Every weight is a slider. Defaults: DEFAULT_SETTINGS in src/lib/logic. */
export interface Settings {
  /**
   * The date the list is worked out for. "today" (the normal case) means the computer's date. A fixed date
   * shows the list as it was on that day ("Show the list as of" in Settings).
   */
  asOf: IsoDate | "today";
  /** true when staff picked the fixed date themselves. A fixed date saved without it came from an older
   *  version, which set the date by itself, and is read as "today". */
  asOfSetByHand?: boolean;
  risk: Record<RiskSituation, number>;
  /** Most the capacity factors can add, e.g. 0.5 = +50%. */
  capacityBoostCap: number;
  /** Most the connection factors can add. */
  connectionBoostCap: number;
  /** Leave out anyone with a real contact (call, meeting, tour) within this many days. */
  quietDays: number;
  /** Thank first: gifts of this many dollars or more... */
  thankMinAmount: number;
  /** ...not thanked after this many days. */
  thankAfterDays: number;
  /** Size of the This week list. */
  listSize: number;
  /** How many at the top get the "top" line. */
  topCount: number;
  /** Slots on This week kept for businesses and faith groups. */
  organizationSlots: number;
  /** Slots on This week kept for new donors. */
  newDonorSlots: number;
  /** Pipeline columns, left to right. Staff can add their own. */
  steps: string[];
  /** Leave a donor alone this many days after a gift before the "Gave this year" list suggests another ask. */
  restDaysAfterGift?: number;
  /** The two-value formula's category weights (Python back end). Each is a slider. */
  weights?: CategoryWeights;
  /** Gifts since contact of this many dollars or more go to the top of Donated, for a thank-you call from the CEO. */
  bigGiftAmount?: number;
  /** How To contact is ordered. "expected_value" = chance of giving x likely gift, highest first. Not a weight: the formula is unchanged. */
  orderBy?: "priority" | "expected_value";
}

export type CategoryKey = "givingHabit" | "timing" | "connection" | "pastGiving" | "capacity";
/** Giving habit, Timing and Connection make Likelihood. Past giving and Capacity make Size. */
export type CategoryWeights = Record<CategoryKey, number>;

/** One scored item inside a category, e.g. "Years in a row": 100. */
export interface ScoredItem {
  label: string;
  /** 0 to 100. null = unknown: left out of the average, never counted as zero. */
  score: number | null;
  /** A few words on why, e.g. "3 fiscal years running". */
  note: string;
  /** true when it came from the invented capacity file. */
  invented: boolean;
}

export interface CategoryScore {
  label: string;
  /** Average of the items that have data. null when none do. For Capacity with few signs known, pulled toward 50. */
  score: number | null;
  /** Capacity only: the plain average of the known signs, which Size is worked out from. Python back end only. */
  knownSignsScore?: number | null;
  /** Capacity only: how much of the category is known, 0 to 1. Python back end only. */
  coverage?: number;
  items: ScoredItem[];
}

// ------------------------------------------------------- what the logic returns

export type ListName = "thank_first" | "this_week" | "for_director" | "gave_this_year";
/** Why a donor is listed. "gave_this_year": they have given this year and, after a rest, could be asked again. */
/** "promised" (back end only): listed only because the donor said they would give and the follow-up date has come. */
export type Situation = RiskSituation | "gave_this_year" | "lapsed_longer" | "promised";
export type NextStep = "call" | "email" | "card";

/** The suggested next step for one donor, worked out from the contacts and the activity log (back end only). */
export interface NextStepDetail {
  /** "wait": nothing to do yet (for example, waiting on a promise). */
  action: NextStep | "wait";
  /** One line, e.g. "Call again: one voicemail so far". */
  text: string;
  /** Why, in a sentence. Not on short rows (lists.all, everyoneElse): it comes with GET /donor/{id}. */
  why?: string;
}
export type FactorGroup = "capacity" | "connection" | "momentum";

/** One thing that moved a donor's score, in words staff can read. */
export interface FactorNote {
  group: FactorGroup;
  /** e.g. "Gave through a donor-advised fund". */
  label: string;
  /** What it added to its boost, e.g. 0.1. */
  boost: number;
  /** true when it came from the invented capacity file. Label it on screen. */
  invented: boolean;
}

/**
 * What a group of similar donors did: "About 2 in 3 donors like this gave in the following 12 months (34 donors)".
 * A group rate, never a prediction about one donor. Always shown with its window and its count.
 */
export interface Chance {
  /** 0 to 100, whole number. */
  percent: number;
  /** How many similar donors the share is based on. Always show it. */
  similarCount: number;
  /** Which donors counted as similar, in words. */
  basis: string;
  /** How many of them gave (back end only). */
  gaveCount?: number;
  /** "about 2 in 3", "fewer than 1 in 20", "nearly all" (back end only). */
  inWords?: string;
  /** A 95% range, sent when the group is small (under 100 donors). null otherwise. Back end only. */
  lowPercent?: number | null;
  highPercent?: number | null;
  /** "the following 12 months" (back end only). */
  window?: string;
  /** The date the group was counted from (back end only). */
  lookBackDate?: IsoDate;
  /** The back end's own full sentence. */
  text?: string;
}

/** Why there is no group rate for anyone, when there is none. Back end only. */
export interface ChanceStatus {
  available: boolean;
  why: string | null;
  lookBackDate: IsoDate;
  windowEnd: IsoDate;
  window: string;
  minimumGroup: number;
}

/** A starting point for a conversation, not a prediction. */
export interface SuggestedAsk {
  low: number;
  high: number;
  /** e.g. "Usually gives $245. Largest gift $280." or "Based on one gift." */
  basis: string;
}

/** One card in the To contact column. */
export interface RankedDonor {
  constituent_id: string;
  display_name: string;
  constituent_type: ConstituentType;
  kind: DonorKind;
  /** 1 = first. Rank within the list it was built for. */
  rank: number;
  /** The rank is by this. Python back end: Giving signals (Likelihood) x Gift size / 100. Browser fallback: the earlier formula. */
  priority: number;
  /** "Giving signals": a weighted score from 0 to 100, not a percentage. Python back end only. */
  likelihood?: number;
  /** How much? 0 to 100. Python back end only. */
  size?: number;
  /** The five category scores behind Likelihood and Size, with every item. Python back end only. */
  categories?: Record<CategoryKey, CategoryScore>;
  /** Plain facts about the donor, worked out from the loaded files: label and value. Python back end only. */
  facts?: { label: string; value: string }[];
  /** Median of their past one-time gifts (or all money gifts), rounded. null when unknown. Python back end only. */
  likelyGift?: number | null;
  /** "one-time gifts" or "all money gifts". Python back end only. */
  likelyGiftBasis?: string | null;
  /** Average given per fiscal year in the years they gave; monthly x 12 if higher. */
  yearlyValue: number;
  /** Where yearlyValue ranks among donors of the same kind, 0 to 100. */
  sizeAmongSimilar: number;
  situation: Situation;
  /** The old card view's figures. The back end still sends them; they do not affect its rank. */
  riskWeight: number;
  capacityBoost: number;
  connectionBoost: number;
  factors: FactorNote[];
  /** null when there is no group of similar donors to count. */
  chance: Chance | null;
  /** The group rate x the likely gift, in dollars. null (shown as "unknown", never $0) when either is unknown. */
  expectedValue: number | null;
  /** One line: "Year-end giver, nothing yet this year". */
  reason: string;
  nextStep: NextStep;
  /** true when the status column and the gift records disagree: show "check status". */
  checkStatus: boolean;
  suggestedAsk: SuggestedAsk | null;
  /** Fiscal years given in a row, counted from the gift records. */
  yearsInARow: number;
  lastGiftDate: IsoDate | null;
  lastGiftAmount: number | null;
  lastContactDate: IsoDate | null;
  lastContactType: string | null;
  isNewDonor: boolean;
  /** The quiet period after a contact ends on this date (back end only). */
  quietUntil?: IsoDate | null;
  /** Marked do not solicit, listed only to fix a failed card: do not ask for money (back end only). */
  doNotAsk?: boolean;
  /** The do-not-solicit cell was blank: check the record before asking (back end only). */
  solicitUnknown?: boolean;
  /** Predictions from the Python engine. Absent when the engine is not running or has no history for this donor. */
  model?: ModelPrediction | null;
  /** From the donor file when it has the values. Python back end only. Never in the file for Claude. */
  phone?: string | null;
  email?: string | null;
  /** The suggested next step, with why (back end only). */
  nextStepDetail?: NextStepDetail | null;
  /** Up to three sentences to use on the call (back end only). Empty: nothing to show. Not on short rows: it
   *  comes with GET /donor/{id} when the card is opened. */
  talkingPoints?: string[];
  /** true: they said they would give, the follow-up date has come and no gift yet. Shown first in To contact. */
  promiseDue?: boolean;
  /** The day they said they would give, and the day to follow up. null when there is no open promise. */
  promisedOn?: IsoDate | null;
  followUpOn?: IsoDate | null;
  /** true on a short row: facts, factors and the scoring items come from GET /donor/{id} when the card is opened. */
  detailOmitted?: boolean;
}

/** A donor waiting on a promise: before the follow-up date they are off To contact (lists.waiting, back end only). */
export interface WaitingOnPromise {
  constituent_id: string;
  display_name: string;
  constituent_type: ConstituentType;
  promisedOn: IsoDate;
  followUpOn: IsoDate;
  /** Where the promise was recorded: logged on this board, or in the export's contact log. */
  source: "board" | "export";
  /** "Said on Nov 1, 2026 they would give; follow up on Nov 20, 2026." */
  text: string;
  nextStepDetail?: NextStepDetail | null;
}

/** One gift that arrived since the last import (back end only). */
export interface NewGift {
  constituent_id: string;
  display_name: string | null;
  gift_id: string;
  gift_date: IsoDate;
  amount: number;
  firstSeen: IsoDate;
  forCeo: boolean;
  thanked: boolean;
  wasContacted: boolean;
}

/** The new gifts in one sentence, with the counts behind it (back end only). null for the sample. */
export interface NewGiftsSummary {
  count: number;
  total: number;
  forCeo: number;
  since: IsoDate | null;
  bigGiftAmount: number;
  /** Gifts first seen at an earlier import and still not thanked (not counted in count, total or forCeo). */
  earlierCount?: number;
  earlierTotal?: number;
  /** "2 new gifts since yesterday, $1,550 in all, 1 for a thank-you call from the CEO, plus 1 earlier gift still to thank." */
  text: string;
}

/** One donor with new gifts, for a card in the Donated column even if they were never contacted (back end only). */
export interface NewGiftDonor {
  constituent_id: string;
  display_name: string | null;
  constituent_type: ConstituentType;
  kind: DonorKind;
  phone: string | null;
  email: string | null;
  hasPhone: boolean | null;
  hasEmail: boolean | null;
  /** The latest new gift. */
  giftDate: IsoDate;
  /** Their new gifts added up. */
  givenSince: number;
  giftCount: number;
  /** At or above the thank-you call amount: the CEO calls. */
  bigGift: boolean;
  /** Every one of their new gifts has been thanked. */
  thanked: boolean;
  wasContacted: boolean;
  doNotSolicit: boolean | null;
}

/** The model's group for a donor: high = top tenth of today's donors, medium = the next 30%, low = the rest. */
export type ModelBand = "high" | "medium" | "low";

/** What the Python engine's model says about one donor. A rank and a band, never shown as a percentage. */
export interface ModelPrediction {
  band: ModelBand;
  /** 1 = the donor the model thinks most likely to give in the next 60 days. */
  rank: number;
  /** How many donors were ranked. */
  rankOf: number;
  /** The back end's adjusted percentage, or null. The screen never shows it: use the band. */
  chance60Pct?: number | null;
  /** Likely gift in the next 60 days if they give: low, likely, high. A range, not a promise. */
  giftLow?: number;
  giftLikely?: number;
  giftHigh?: number;
}

/** How the model did when tested against the same date last year. Show it; never hide it. */
export interface ModelBackTest {
  asOf: IsoDate;
  donors: number;
  gaveWithin60Days: number;
  shareWhoGavePct: number;
  /** Of the model's top 20, how many gave. */
  top20WhoGave: number;
  /** The same count for a simple rule (most recent donors first), to compare against. */
  top20ByMostRecentGiftWhoGave: number;
  topTenthShareOfDollarsPct: number | null;
  rankingScore: number | null;
  /** How often the actual gift fell inside the predicted range. */
  giftRangeHitPct?: number;
  whatMatteredMost?: string[];
  /** The harder test: monthly donors left out. */
  withoutMonthlyDonors?: { donors: number; shareWhoGavePct: number; top20WhoGave: number };
}

export interface ModelReport {
  available: boolean;
  /** Why not, in plain words, when available is false. */
  why?: string;
  horizonDays?: number;
  trainingExamples?: number;
  trainingDonors?: number;
  /** What it learned from, in words. */
  learnedFrom?: string;
  usesContacts?: boolean;
  contactsLogged?: number;
  /** How it did when tested, in one plain sentence, e.g. "tested on 10 dates: better than a simple rule". */
  verdict?: string;
  /** The numbers behind the verdict, in words. */
  verdictDetail?: string;
  testedDates?: number;
  /** "high = the top tenth of today's donors ...". */
  bandsExplained?: string;
  /** Whether the back end thinks its percentage is good enough to show. The screen shows bands either way. */
  percentShown?: boolean;
  percentWhy?: string;
  whatMatteredMost?: string[];
  scoredDonors?: number;
  /** The most recent test date, in the older shape. */
  backTest?: ModelBackTest | null;
  backTestWhy?: string;
}

/** Which files arrived and which are missing. */
export interface FileCheckReport {
  ok: boolean;
  missingRequired: string[];
  summary: string;
  cautions: string[];
  items?: { kind: string; label: string; needed: "required" | "recommended" | "optional"; found: boolean; rows: number; skipped: number; fileName: string | null; note: string }[];
}

/** The full answer from the Python engine. `lists` has the same shape as the browser's own logic returns. */
export interface EngineResult {
  engine: { name: string; version: string };
  /** The date the lists were worked out for (today, unless a fixed date was asked for). */
  asOf: IsoDate;
  asOfIsToday: boolean;
  lists: CallLists;
  /** Older back ends: every donor with a reason to contact, with nobody left out for a recent contact. */
  everyone?: RankedDonor[];
  /** Short rows for the donors left off lists.all only for the quiet period (or waiting on a promise). lists.all plus
   *  these is everyone with a reason to contact. For cards past the first column. */
  everyoneElse?: RankedDonor[];
  /** Gifts since the last import, largest first (back end only). */
  newGifts?: NewGift[];
  newGiftsSummary?: NewGiftsSummary | null;
  /** One row per donor with new gifts, largest first, for the Donated column. */
  newGiftDonors?: NewGiftDonor[];
  /** A new export failed its check, and the files loaded before are still in use. */
  keptEarlierFiles?: boolean;
  tracking: TrackingCount[];
  modelReport: ModelReport;
  files: FileReport[];
  /** Which files arrived and which are missing. When ok is false, nobody is ranked. */
  fileCheck: FileCheckReport;
  /** Every note about the files and the ranking, in plain sentences. */
  warnings: string[];
  latestGiftDate: IsoDate | null;
  /** The files as the back end read them. The screen uses these and does not read the files itself. Not sent by
   *  /rank (the files do not change with the settings): keep the copy from the load (see withEngineData). */
  data: DonorData;
  /** Tables whose donor ID, gift date or amount column was not recognised: ask which column is which. */
  needsColumns: ColumnQuestion[];
}

/** One card on the Thank first list. Not scored; shown first. */
export interface ThankItem {
  constituent_id: string;
  display_name: string;
  constituent_type: ConstituentType;
  gift_id: string;
  gift_date: IsoDate;
  amount: number;
  in_kind_pounds: number | null;
  daysWaiting: number;
  reason: string;
  nextStep: NextStep;
  /** A do-not-solicit donor can still be thanked: thank only, no ask. */
  thankOnly: boolean;
  /** From the donor file when it has the values. Python back end only. Never in the file for Claude. */
  phone?: string | null;
  email?: string | null;
}

/** How many donors were left out, and why. */
export interface LeftOut {
  doNotSolicit: number;
  contactedRecently: number;
  /** Gave within the rest period (six months), so not asked again yet. */
  gaveRecently?: number;
  noSituation: number;
  /** Waiting on a promise until its follow-up date (back end only). */
  waitingOnPromise?: number;
}

export interface CallLists {
  asOf: IsoDate;
  thankFirst: ThankItem[];
  thisWeek: RankedDonor[];
  forDirector: RankedDonor[];
  /** Donors who gave this year and have had a rest since: still possible donors. Python back end only. */
  gaveThisYear?: RankedDonor[];
  /** How many such donors there are in all; the list shows the top of them. */
  gaveThisYearCount?: number;
  /** Every scored donor, best first, for sorting and for the column totals. */
  all: RankedDonor[];
  /** Donors waiting on a promise, soonest follow-up first (back end only). */
  waiting?: WaitingOnPromise[];
  /** The date the lists are for, and whether it is today. Python back end only. */
  asOfIsToday?: boolean;
  /** Notes from the ranking (the back end puts them in EngineResult.warnings too). Python back end only. */
  warnings?: string[];
  /** Why there is no group rate, when there is none. Python back end only. */
  chanceStatus?: ChanceStatus;
  /** The formula in words, and the weights used. Python back end only. */
  formula?: string;
  weights?: CategoryWeights;
  leftOut: LeftOut;
}

/** "5 of 23 meetings were followed by a gift within 60 days". A tracked count, not proof. */
export interface TrackingCount {
  contact_type: string;
  contacts: number;
  followedByGift: number;
  /** The same donors, same window, a year earlier. */
  sameDonorsYearEarlier: number;
}

// -------------------------------------------------------------- the activity log

export type Channel = "called" | "emailed" | "mailed";
export type CallResult = "no_answer" | "left_voicemail" | "spoke";
/** What can be logged: a call's result, or "promised" (the donor said they will give later). */
export type LogResult = CallResult | "promised";

/** One logged move or contact. Kept in the browser only. */
export interface Activity {
  id: string;
  constituent_id: string;
  date: IsoDate;
  /** The column the card is in after this activity. */
  step: string;
  channel: Channel | null;
  result: LogResult | null;
  /** With result "promised": the day to follow up. Without it the back end uses 30 days after the contact. */
  follow_up_on?: IsoDate | null;
  notes: string;
}

/** A file ready to download. */
export interface ExportFile {
  fileName: string;
  mimeType: string;
  content: string;
  /** false only for the file for Claude. */
  hasNames: boolean;
}
