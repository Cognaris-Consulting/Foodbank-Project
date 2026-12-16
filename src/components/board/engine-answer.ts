// The back end's answer, made ready for the board. Pure: no fetching, no clock.
//
// To keep each answer small the back end sends:
//   - the files as read ("data") only after a load, never from /rank, so the board keeps the copy it has;
//   - short rows in lists.all, lists.forDirector, lists.gaveThisYear and everyoneElse, without the facts,
//     factors and scoring items, which come from GET /donor/{id} when a card is opened;
//   - everyoneElse in place of the old "everyone" (lists.all + everyoneElse is everyone).

import type { CallLists, EngineResult, RankedDonor } from "@/types";

/** A row that is safe to use everywhere on the board: a short row has no factors, so it gets an empty list. */
export function fullEnough(row: RankedDonor): RankedDonor {
  return Array.isArray(row.factors) ? row : { ...row, factors: [] };
}

function rowsOf(lists: CallLists): CallLists {
  return {
    ...lists,
    thisWeek: lists.thisWeek.map(fullEnough),
    forDirector: lists.forDirector.map(fullEnough),
    all: lists.all.map(fullEnough),
    ...(lists.gaveThisYear ? { gaveThisYear: lists.gaveThisYear.map(fullEnough) } : {}),
  };
}

/**
 * The answer as the board uses it: the files as read from `previous` when this answer has none (a re-rank), and
 * every row safe to use. Returns null when neither has the files (nothing to show).
 */
export function withEngineData(next: EngineResult, previous: Pick<EngineResult, "data"> | null): EngineResult | null {
  const data = next.data ?? previous?.data;
  if (!data) return null;
  return {
    ...next,
    data,
    lists: rowsOf(next.lists),
    ...(next.everyoneElse ? { everyoneElse: next.everyoneElse.map(fullEnough) } : {}),
    ...(next.everyone ? { everyone: next.everyone.map(fullEnough) } : {}),
  };
}

/**
 * Every donor with a reason to contact, one row each, for cards past the first column. The fuller row wins:
 * This week's rows carry everything, the other lists carry short rows.
 */
export function everyoneOf(result: EngineResult): RankedDonor[] {
  if (result.everyone) return result.everyone.map(fullEnough);
  const seen = new Map<string, RankedDonor>();
  const add = (rows: RankedDonor[] | undefined) => {
    for (const r of rows ?? []) if (!seen.has(r.constituent_id)) seen.set(r.constituent_id, fullEnough(r));
  };
  add(result.lists.thisWeek);
  add(result.lists.all);
  add(result.lists.gaveThisYear);
  add(result.lists.forDirector);
  add(result.everyoneElse);
  return [...seen.values()];
}

/** Said when a new export could not be used and the board from the export before it is still showing. */
export const KEPT_EARLIER = "The board from the earlier export was kept until this one can be read.";

/** The sentences to show for an export that was not loaded, beside the back end's own: says the earlier board was kept. */
export function keptEarlierNote(result: Pick<EngineResult, "keptEarlierFiles">): string[] {
  return result.keptEarlierFiles ? [KEPT_EARLIER] : [];
}

/** A card's row with the detail from GET /donor/{id} laid over it. The card's own row keeps its rank and figures
 *  when the detail has none. */
export function withDetail(row: RankedDonor, detail: RankedDonor | null): RankedDonor {
  if (!detail || detail.constituent_id !== row.constituent_id) return row;
  const merged: RankedDonor = { ...row, ...detail, rank: row.rank };
  delete merged.detailOmitted;
  return fullEnough(merged);
}
