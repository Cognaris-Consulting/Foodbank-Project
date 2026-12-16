// The board with rows as the back end now sends them (one-file export, canonical kinds). Invented values only.
import { describe, expect, test } from "vitest";
import type { CallLists, Contact, DonorData, Gift, RankedDonor } from "@/types";
import { DEFAULT_SETTINGS } from "@/lib/logic";
import { NO_FILTERS, buildColumns, buildModel, exportTouch, givenMoney, scoreBreakdown } from "./pipeline";

const gift = (extra: Partial<Gift>): Gift => ({
  gift_id: "G1", constituent_id: "X1", gift_date: "2026-11-20", amount: 500, payment_method: "Check", gift_type: "Cash", kind: "one_time", in_kind_pounds: null, acknowledged: true, ...extra,
});

describe("gifts that are not money received", () => {
  test("pledges, write-offs, refunds and in-kind gifts are not counted", () => {
    expect(givenMoney(gift({}))).toBe(true);
    for (const kind of ["pledge", "write_off", "refund", "in_kind"] as const) expect(givenMoney(gift({ kind }))).toBe(false);
    expect(givenMoney(gift({ counts_as_money: false }))).toBe(false);
    expect(givenMoney(gift({ amount: -50 }))).toBe(false);
  });
});

describe("contacts from a real export, by the back end's kinds", () => {
  const contact = (contact_type: string, contact_kind: string | null): Contact => ({ date: "2026-12-10", constituent_id: "X1", staff_role: "", contact_type, outcome: "", contact_kind });
  test("an unfamiliar wording is read by its kind", () => {
    expect(exportTouch(contact("Phone - Outbound", "call"))).toEqual({ verb: "Called", kind: "called", real: true });
    expect(exportTouch(contact("E-Mail", "email"))).toMatchObject({ kind: "emailed", real: true });
    expect(exportTouch(contact("Gala table", "event"))).toMatchObject({ kind: "met", real: false });
  });
  test("a thank-you or receipt is history only", () => {
    expect(exportTouch(contact("Thank You Letter", "mail"))).toEqual({ verb: "Thank-you sent", kind: null, real: false });
    expect(exportTouch(contact("Tax receipt", "mail")).kind).toBeNull();
  });
});

describe("a pledge after a call does not put the card in Donated", () => {
  const data: DonorData = {
    donors: [{ constituent_id: "X1", display_name: "Pat Example", constituent_type: "Individual", kind: "person", has_email: true, has_phone: true, do_not_solicit: null, assigned_to: null, monthly_status: null, monthly_amount: null, giving_society_fy26: null, volunteer_hours_last_12_mo: null, events_attended: [] }],
    gifts: [gift({ gift_date: "2025-12-01" }), gift({ gift_id: "G2", gift_date: "2026-12-12", kind: "pledge", counts_as_money: false, amount: 1000 })],
    contacts: [],
    capacity: [],
    latestGiftDate: "2026-12-12",
    files: [],
    warnings: [],
  };
  const ranked = { constituent_id: "X1", display_name: "Pat Example", constituent_type: "Individual", kind: "person", rank: 1, priority: 40, likelihood: 60, size: 66, yearlyValue: 500, sizeAmongSimilar: 50, situation: "lapsed_one_year", riskWeight: 0.5, capacityBoost: 0, connectionBoost: 0, factors: [], chance: null, expectedValue: null, reason: "Gave last year.", nextStep: "call", checkStatus: false, suggestedAsk: null, yearsInARow: 1, lastGiftDate: "2025-12-01", lastGiftAmount: 500, lastContactDate: null, lastContactType: null, isNewDonor: false } as RankedDonor;
  const lists = { asOf: "2026-12-16", thankFirst: [], thisWeek: [ranked], forDirector: [], all: [ranked], leftOut: { doNotSolicit: 0, contactedRecently: 0, noSituation: 0 } } as CallLists;
  const settings = { ...DEFAULT_SETTINGS, asOf: "2026-12-16" };

  test("the call is logged, the pledge is not a gift", () => {
    const called = { id: "a1", constituent_id: "X1", date: "2026-12-10", step: "Contacted", channel: "called" as const, result: "no_answer" as const, notes: "" };
    const columns = buildColumns(buildModel({ data, lists, everyone: [ranked], settings, activities: [called] }), NO_FILTERS);
    const where = columns.find((c) => c.cards.some((card) => card.constituentId === "X1"))!;
    expect(where.step).toBe("Contacted");
  });

  test("unknown expected dollars stay unknown on the card and count as nothing in the totals", () => {
    const columns = buildColumns(buildModel({ data, lists, everyone: [ranked], settings, activities: [] }), NO_FILTERS);
    expect(columns[0].cards[0].expectedValue).toBeNull();
    expect(columns[0].totals.expectedValue).toBe(0);
  });

  test('the Likelihood score is called "Giving signals", never "Chance to give"', () => {
    const parts = scoreBreakdown(ranked);
    expect(parts.formula).toBe("Giving signals × Gift size");
    expect(parts.parts[0].label).toBe("Giving signals");
    expect(JSON.stringify(parts)).not.toMatch(/Chance to give/);
  });
});
