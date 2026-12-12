// Every number the formula uses lives here, so a slider (or a later settings file) can change it.
// The defaults are placeholders until the food bank says which signals they trust.

import type { Settings } from "@/types";

/** The two-value formula's starting weights (Python back end). Each is a slider. */
export const DEFAULT_WEIGHTS = { givingHabit: 40, timing: 35, connection: 25, pastGiving: 60, capacity: 40 } as const;

export const DEFAULT_SETTINGS: Settings = {
  asOf: "2026-12-11",
  risk: {
    card_failed: 0.9,
    lapsed_two_years: 0.7,
    lapsed_one_year: 0.5,
    first_gift_this_season: 0.4,
  },
  capacityBoostCap: 0.5,
  connectionBoostCap: 0.5,
  quietDays: 30,
  thankMinAmount: 100,
  thankAfterDays: 5,
  listSize: 20,
  topCount: 10,
  organizationSlots: 3,
  newDonorSlots: 2,
  restDaysAfterGift: 183,
  steps: ["To contact", "Contacted", "Responded", "Donated", "Thanked"],
  bigGiftAmount: 1000,
};

/** What each factor adds to its boost. Boosts are capped by the settings above. */
export const FACTOR_WEIGHTS = {
  // capacity: from the gift records
  plannedGiftVehicle: 0.2, // gave through stock, a donor-advised fund or workplace giving
  // capacity: from the optional capacity file (invented in today's demo)
  homeValue: { under_200k: 0, "200k_400k": 0, "400k_700k": 0.05, "700k_1m": 0.1, "1m_2m": 0.2, "2m_plus": 0.3 },
  yearsInHome: { under_3: 0, "3_9": 0, "10_19": 0.03, "20_plus": 0.05 },
  otherProperties: 0.1,
  largeLand: 0.1,
  foundationAssets: { under_1m: 0, "1m_10m": 0.1, "10m_100m": 0.2, "100m_plus": 0.3 },
  foundationGrants: { under_50k: 0, "50k_250k": 0.05, "250k_1m": 0.1, "1m_plus": 0.2 },
  // connection
  openPledge: 0.15, // said they will give at year end, and no gift since
  warehouseTour: 0.15,
  volunteerMany: 0.15, // 12 hours or more in the last 12 months
  volunteerSome: 0.08,
  events: 0.1,
  goodContact: 0.1,
  foodDrive: 0.1,
  // momentum
  yearsInARow: 0.1, // three fiscal years or more in a row
  givingUp: 0.05,
  usualMonthNow: 0.1, // their usual giving month is this month or next
} as const;

/** A monthly gift counts as "still arriving" if one came in this many days before the as-of date. */
export const MONTHLY_STILL_ARRIVING_DAYS = 45;
/** Contact types that count as a real contact. Thank-you cards do not. */
export const REAL_CONTACT_TYPES = ["phone call", "meeting", "warehouse tour"];
/** Outcomes that count as a good contact for the connection boost. */
export const GOOD_OUTCOMES = ["good conversation", "interested in backpack program", "asked for a tour", "will give at year end", "updated card"];
/** Payment methods that suggest capacity. */
export const CAPACITY_METHODS = ["stock", "daf grant", "workplace giving"];
