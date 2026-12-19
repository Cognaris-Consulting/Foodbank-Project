// One-click logging, promises, new gifts and the back end's smaller answers, on the board. Invented values only.
import { describe, expect, test } from "vitest";
import type { Activity, CallLists, DonorData, EngineResult, NewGiftDonor, RankedDonor, WaitingOnPromise } from "@/types";
import { DEFAULT_SETTINGS } from "@/lib/logic";
import { toThankCount } from "./board-column";
import { KEPT_EARLIER, everyoneOf, fullEnough, keptEarlierNote, withDetail, withEngineData } from "./engine-answer";
import { CORE_STEPS, NO_FILTERS, STEP_CONTACTED, STEP_DONATED, STEP_RESPONDED, STEP_THANKED, buildColumns, buildModel, callList, nameOf, promiseDates, stepAfterLog, type BoardSource } from "./pipeline";

const ASOF = "2026-12-16";
const settings = { ...DEFAULT_SETTINGS, asOf: ASOF, steps: CORE_STEPS };

const donor = (id: string, name = `Donor ${id}`) => ({
  constituent_id: id, display_name: name, constituent_type: "Individual" as const, kind: "person" as const, has_email: true, has_phone: true, do_not_solicit: false,
  assigned_to: null, monthly_status: null, monthly_amount: null, giving_society_fy26: null, volunteer_hours_last_12_mo: null, events_attended: [],
});

const row = (id: string, extra: Partial<RankedDonor> = {}): RankedDonor =>
  ({
    constituent_id: id, display_name: `Donor ${id}`, constituent_type: "Individual", kind: "person", rank: 1, priority: 50, yearlyValue: 300, sizeAmongSimilar: 50,
    situation: "lapsed_one_year", riskWeight: 0.5, capacityBoost: 0, connectionBoost: 0, factors: [], chance: null, expectedValue: null, reason: "Gave last year.",
    nextStep: "call", checkStatus: false, suggestedAsk: null, yearsInARow: 1, lastGiftDate: "2025-12-01", lastGiftAmount: 300, lastContactDate: null, lastContactType: null, isNewDonor: false,
    ...extra,
  }) as RankedDonor;

const data = (ids: string[]): DonorData => ({ donors: ids.map((id) => donor(id)), gifts: [], contacts: [], capacity: [], latestGiftDate: ASOF, files: [], warnings: [] });

const lists = (all: RankedDonor[], extra: Partial<CallLists> = {}): CallLists =>
  ({ asOf: ASOF, thankFirst: [], thisWeek: all.slice(0, 1), forDirector: [], all, leftOut: { doNotSolicit: 0, contactedRecently: 0, noSituation: 0 }, ...extra }) as CallLists;

const newGift = (id: string, givenSince: number, extra: Partial<NewGiftDonor> = {}): NewGiftDonor => ({
  constituent_id: id, display_name: `Donor ${id}`, constituent_type: "Individual", kind: "person", phone: null, email: null, hasPhone: true, hasEmail: true,
  giftDate: "2026-12-15", givenSince, giftCount: 1, bigGift: givenSince >= 1000, thanked: false, wasContacted: false, doNotSolicit: false, ...extra,
});

const act = (id: string, constituent_id: string, step: string, extra: Partial<Activity> = {}): Activity => ({ id, constituent_id, date: ASOF, step, channel: null, result: null, notes: "", ...extra });

function board(source: Partial<BoardSource> & { all: RankedDonor[]; ids: string[] }) {
  const { all, ids, ...rest } = source;
  const model = buildModel({ data: data(ids), lists: lists(all), everyone: all, settings, activities: [], ...rest });
  const columns = buildColumns(model, NO_FILTERS);
  const where = (id: string) => columns.find((c) => c.cards.some((card) => card.constituentId === id));
  const card = (id: string) => where(id)?.cards.find((c) => c.constituentId === id);
  return { columns, where: (id: string) => where(id)?.step, card };
}

describe("one-click logging moves the card as the rules say", () => {
  test("a call, an email, a card and a promise from To contact", () => {
    expect(stepAfterLog(CORE_STEPS, "To contact", "called", "spoke")).toBe(STEP_RESPONDED);
    expect(stepAfterLog(CORE_STEPS, "To contact", "called", "left_voicemail")).toBe(STEP_CONTACTED);
    expect(stepAfterLog(CORE_STEPS, "To contact", "called", "no_answer")).toBe(STEP_CONTACTED);
    expect(stepAfterLog(CORE_STEPS, "To contact", "emailed", null)).toBe(STEP_CONTACTED);
    expect(stepAfterLog(CORE_STEPS, "To contact", null, "promised")).toBe(STEP_RESPONDED);
  });
  test("never backwards; on Donated, reaching them is the thank-you", () => {
    expect(stepAfterLog(CORE_STEPS, STEP_RESPONDED, "called", "no_answer")).toBe(STEP_RESPONDED);
    expect(stepAfterLog(CORE_STEPS, STEP_DONATED, "called", "spoke")).toBe(STEP_THANKED);
    expect(stepAfterLog(CORE_STEPS, STEP_DONATED, "mailed", null)).toBe(STEP_THANKED);
    expect(stepAfterLog(CORE_STEPS, STEP_DONATED, "called", "no_answer")).toBe(STEP_DONATED);
    expect(stepAfterLog(CORE_STEPS, STEP_DONATED, null, "promised")).toBe(STEP_DONATED);
  });
  test("the follow-up choices under Will give later", () => {
    expect(promiseDates("2026-12-16").map((c) => c.date)).toEqual(["2026-12-30", "2027-01-16", "2026-12-31"]);
    expect(promiseDates("2026-11-01").map((c) => c.date)).toEqual(["2026-11-15", "2026-12-01", "2026-12-15"]);
    expect(promiseDates("2027-01-31")[1].date).toBe("2027-02-28");
    expect(promiseDates("2026-12-31")[2].date).toBe("2027-12-15");
  });
});

describe("promises", () => {
  test("a promise just logged here shows in Responded with its follow-up date", () => {
    const b = board({ all: [row("A")], ids: ["A"], activities: [act("p1", "A", STEP_RESPONDED, { result: "promised", follow_up_on: "2027-01-16" })] });
    expect(b.where("A")).toBe(STEP_RESPONDED);
    expect(b.card("A")?.promise).toEqual({ promisedOn: ASOF, followUpOn: "2027-01-16", due: false });
    expect(b.card("A")?.history[0].verb).toBe("Said they will give");
  });
  test("a promise from the export waits in Responded", () => {
    const waiting: WaitingOnPromise = { constituent_id: "W", display_name: "Donor W", constituent_type: "Individual", promisedOn: "2026-12-01", followUpOn: "2026-12-20", source: "export", text: "Said on Dec 1, 2026 they would give; follow up on Dec 20, 2026." };
    const model = buildModel({ data: data(["A", "W"]), lists: lists([row("A")], { waiting: [waiting] }), everyone: [row("A"), row("W")], settings, activities: [] });
    const responded = buildColumns(model, NO_FILTERS).find((c) => c.step === STEP_RESPONDED)!;
    expect(responded.cards.map((c) => [c.constituentId, c.promise?.followUpOn, c.statusLine])).toEqual([["W", "2026-12-20", waiting.text]]);
  });
  test("a promise that is due goes to the top of To contact, even from Responded", () => {
    const due = row("P", { priority: 5, promiseDue: true, promisedOn: "2026-11-16", followUpOn: "2026-12-15" });
    const all = [row("A", { priority: 90 }), due];
    expect(callList({ donorById: new Map() }, { all }).map((r) => r.constituent_id)).toEqual(["P", "A"]);
    const b = board({ all, ids: ["A", "P"], activities: [act("p1", "P", STEP_RESPONDED, { date: "2026-11-16", result: "promised" })] });
    expect(b.columns[0].cards[0]).toMatchObject({ constituentId: "P", rank: 1, promise: { due: true, promisedOn: "2026-11-16" } });
  });
  test("something logged after the promise keeps the card where staff put it", () => {
    const due = row("P", { promiseDue: true, promisedOn: "2026-11-16", followUpOn: "2026-12-15" });
    const b = board({ all: [due], ids: ["P"], activities: [act("c1", "P", STEP_CONTACTED, { date: "2026-12-16", channel: "called", result: "no_answer" })] });
    expect(b.where("P")).toBe(STEP_CONTACTED);
  });
});

describe("new gifts since the last import", () => {
  test("at the top of Donated, largest first, whether or not they were contacted", () => {
    const b = board({ all: [row("A"), row("B")], ids: ["A", "B", "C"], newGiftDonors: [newGift("C", 250), newGift("A", 1500)] });
    const donated = b.columns.find((c) => c.step === STEP_DONATED)!;
    expect(donated.cards.map((c) => c.constituentId)).toEqual(["A", "C"]);
    expect(donated.cards[0]).toMatchObject({ newGift: { amount: 1500, date: "2026-12-15", forCeo: true }, bigGift: true, awaitingThanks: true });
    expect(b.columns[0].cards.map((c) => c.constituentId)).toEqual(["B"]); // not also in To contact
    expect(toThankCount(donated)).toBe(2);
  });
  test("thanked by the back end: not shown as new", () => {
    const b = board({ all: [], ids: ["C"], newGiftDonors: [newGift("C", 250, { thanked: true })] });
    expect(b.where("C")).toBeUndefined();
  });
  test("moving the card to Donated, thanked clears it", () => {
    const b = board({ all: [], ids: ["C"], newGiftDonors: [newGift("C", 250)], activities: [act("t1", "C", STEP_THANKED)] });
    expect(b.where("C")).toBe(STEP_THANKED);
    expect(b.card("C")?.newGift ?? null).toBeNull();
  });
  test("a one-click Spoke on the Donated card clears it and lands in Donated, thanked", () => {
    const b = board({ all: [], ids: ["C"], newGiftDonors: [newGift("C", 250)], activities: [act("s1", "C", STEP_THANKED, { channel: "called", result: "spoke" })] });
    expect(b.where("C")).toBe(STEP_THANKED);
  });
  test("a call nobody answered leaves it waiting in Donated", () => {
    const b = board({ all: [], ids: ["C"], newGiftDonors: [newGift("C", 250)], activities: [act("n1", "C", STEP_DONATED, { channel: "called", result: "no_answer" })] });
    expect(b.card("C")).toMatchObject({ step: STEP_DONATED, newGift: { amount: 250 } });
    expect(b.card("C")?.history[0].activityId).toBe("n1");
  });
});

describe("names", () => {
  test("a blank name shows the donor ID", () => {
    expect(nameOf("  ", "C123")).toBe("C123");
    expect(nameOf(null, "C123")).toBe("C123");
    expect(nameOf("Pat", "C123")).toBe("Pat");
    const b = board({ all: [row("Z", { display_name: "" })], ids: ["Z"] });
    expect(b.card("Z")?.name).toBe("Z");
  });
});

describe("the back end's smaller answers", () => {
  const short = { ...row("B"), detailOmitted: true } as RankedDonor;
  delete (short as Partial<RankedDonor>).factors;
  const result = { lists: lists([row("A", { reason: "full" }), short]), everyoneElse: [{ ...row("Q"), factors: undefined } as unknown as RankedDonor] } as unknown as EngineResult;

  test("a re-rank keeps the files already read", () => {
    const first = { data: data(["A"]) };
    expect(withEngineData(result, first)?.data).toBe(first.data);
    expect(withEngineData(result, null)).toBeNull();
  });
  test("short rows are safe to use and everyone is lists.all plus everyoneElse", () => {
    expect(fullEnough(short).factors).toEqual([]);
    const ready = withEngineData(result, { data: data(["A"]) })!;
    expect(everyoneOf(ready).map((r) => r.constituent_id)).toEqual(["A", "B", "Q"]);
    expect(everyoneOf(ready).every((r) => Array.isArray(r.factors))).toBe(true);
  });
  test("an opened card takes the detail but keeps its own rank", () => {
    const detail = row("B", { rank: 40, facts: [{ label: "First gift", value: "2019" }] });
    const merged = withDetail({ ...short, rank: 3 }, detail);
    expect(merged.rank).toBe(3);
    expect(merged.facts).toHaveLength(1);
    expect(merged.detailOmitted).toBeUndefined();
    expect(withDetail(short, row("OTHER"))).toBe(short);
  });
});

describe("an export that could not be used", () => {
  test("says the earlier board was kept when the back end kept it", () => {
    expect(keptEarlierNote({ keptEarlierFiles: true })).toEqual([KEPT_EARLIER]);
    expect(KEPT_EARLIER).toBe("The board from the earlier export was kept until this one can be read.");
    expect(keptEarlierNote({ keptEarlierFiles: false })).toEqual([]);
    expect(keptEarlierNote({})).toEqual([]);
  });
});

describe("a short row opened as a card", () => {
  test("the next step's reason and the talking points come with the detail", () => {
    const short = { constituent_id: "S1", rank: 4, detailOmitted: true, nextStepDetail: { action: "call", text: "Call: nothing tried yet" } } as unknown as RankedDonor;
    const detail = {
      constituent_id: "S1",
      rank: 0,
      factors: [],
      nextStepDetail: { action: "call", text: "Call: nothing tried yet", why: "No call, email or letter is on record since their last gift." },
      talkingPoints: ["Gave once: $120 on Jun 1, 2025."],
    } as unknown as RankedDonor;
    const merged = withDetail(short, detail);
    expect(merged.nextStepDetail?.why).toBe("No call, email or letter is on record since their last gift.");
    expect(merged.talkingPoints).toEqual(["Gave once: $120 on Jun 1, 2025."]);
    expect(merged.rank).toBe(4);
    expect(merged.detailOmitted).toBeUndefined();
  });
});
