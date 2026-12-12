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
  /** A blank or unreadable value is read as true, so nobody is asked by mistake. */
  do_not_solicit: boolean;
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

export type GiftKind = "one_time" | "recurring" | "event" | "sponsorship" | "grant" | "in_kind" | "other";

export interface Gift {
  gift_id: string;
  constituent_id: string;
  gift_date: IsoDate;
  /** Dollars. 0 for in-kind gifts: they count as engagement, not value. */
  amount: number;
  payment_method: string;
  appeal_code: string | null;
  fund: string | null;
  /** The export's text, e.g. "In-kind food drive: 1578 lb". */
  gift_type: string;
  /** gift_type sorted into a fixed set. */
  kind: GiftKind;
  /** Pounds, for food drive gifts. */
  in_kind_pounds: number | null;
  acknowledged: boolean;
  acknowledged_on: IsoDate | null;
}

export interface Contact {
  date: IsoDate;
  constituent_id: string;
  staff_role: string;
  contact_type: string;
  outcome: string;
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
}

// -------------------------------------------------------------------- settings

export type RiskSituation = "card_failed" | "lapsed_two_years" | "lapsed_one_year" | "first_gift_this_season";

/** Every weight is a slider. Defaults: DEFAULT_SETTINGS in src/lib/logic. */
export interface Settings {
  /** Fixed "as of" date. Never the computer's clock. */
  asOf: IsoDate;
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
export type Situation = RiskSituation | "gave_this_year" | "lapsed_longer";
export type NextStep = "call" | "email" | "card";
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

/** "Chance of giving by June: 69% (45 similar donors last year)". */
export interface Chance {
  /** 0 to 100, whole number. */
  percent: number;
  /** How many similar donors last year the share is based on. Always show it. */
  similarCount: number;
  /** Which donors counted as similar, in words. */
  basis: string;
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
  /** The rank is by this. Python back end: Likelihood (chance to give) x Size (gift size, in dollars) / 100. Browser fallback: the earlier formula. */
  priority: number;
  /** Will they give? 0 to 100. Python back end only. */
  likelihood?: number;
  /** How much? 0 to 100. Python back end only. */
  size?: number;
  /** The five category scores behind Likelihood and Size, with every item. Python back end only. */
  categories?: Record<CategoryKey, CategoryScore>;
  /** Plain facts about the donor, worked out from the loaded files: label and value. Python back end only. */
  facts?: { label: string; value: string }[];
  /** Median of their past one-time gifts, rounded. null when they have none. Python back end only. */
  likelyGift?: number | null;
  /** Average given per fiscal year in the years they gave; monthly x 12 if higher. */
  yearlyValue: number;
  /** Where yearlyValue ranks among donors of the same kind, 0 to 100. */
  sizeAmongSimilar: number;
  situation: Situation;
  riskWeight: number;
  capacityBoost: number;
  connectionBoost: number;
  factors: FactorNote[];
  /** null when there is no group of similar donors to count. */
  chance: Chance | null;
  /** yearlyValue x chance. 0 when chance is null. */
  expectedValue: number;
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
  /** Predictions from the Python engine. Absent when the engine is not running or has no history for this donor. */
  model?: ModelPrediction | null;
  /** From the donor file when it has the values. Python back end only. Never in the file for Claude. */
  phone?: string | null;
  email?: string | null;
}

/** What the Python engine's models say about one donor. Learned from the loaded gift history. */
export interface ModelPrediction {
  /** Chance of a gift in the next 60 days, 0 to 100. */
  chance60Pct: number;
  /** Chance the donor has not stopped giving for good, 0 to 100. null when that model did not fit. */
  stillActivePct: number | null;
  /** Likely gift in the next 60 days if they give: low, likely, high. A range, not a promise. */
  giftLow?: number;
  giftLikely?: number;
  giftHigh?: number;
  /** chance x likely gift, in dollars. */
  expected60?: number;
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
  backTest?: ModelBackTest | null;
  backTestWhy?: string;
  stillActiveModel?: boolean;
}

/** The full answer from the Python engine. `lists` has the same shape as the browser's own logic returns. */
export interface EngineResult {
  engine: { name: string; version: string };
  lists: CallLists;
  /** Every donor with a reason to contact, with nobody left out for a recent contact. For cards past the first column. */
  everyone: RankedDonor[];
  tracking: TrackingCount[];
  modelReport: ModelReport;
  files: FileReport[];
  /** Which files arrived and which are missing. When ok is false, nobody is ranked. */
  fileCheck?: { ok: boolean; missingRequired: string[]; summary: string; cautions: string[] };
  warnings: string[];
  latestGiftDate: IsoDate | null;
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

/** One logged move or contact. Kept in the browser only. */
export interface Activity {
  id: string;
  constituent_id: string;
  date: IsoDate;
  /** The column the card is in after this activity. */
  step: string;
  channel: Channel | null;
  result: CallResult | null;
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
