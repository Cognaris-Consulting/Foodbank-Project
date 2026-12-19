// The longest bar in a column is measured against its top card. When To contact is ordered by expected dollars,
// a donor whose expected dollars are unknown must count as nothing, not break the measure. Invented cards only.
import { describe, expect, test } from "vitest";
import { columnTopScore } from "./board-column";
import type { BoardCard, BoardColumn } from "./pipeline";

const card = (key: string, rank: number | null, priority: number, expectedValue: number | null) =>
  ({ key, rank, ranked: { priority }, expectedValue }) as unknown as BoardCard;

const column = (order: string, cards: BoardCard[]) => ({ step: "To contact", order, cards }) as unknown as BoardColumn;

describe("columnTopScore", () => {
  test("ordered by expected dollars: the highest known figure, unknown counts as nothing", () => {
    expect(columnTopScore(column("expected_value", [card("a", 1, 40, 250), card("b", 2, 90, null), card("c", 3, 10, 120)]))).toBe(250);
  });

  test("every expected figure unknown: zero, so no bar is drawn", () => {
    expect(columnTopScore(column("expected_value", [card("a", 1, 40, null), card("b", 2, 90, null)]))).toBe(0);
  });

  test("ordered by the formula: the highest rounded score", () => {
    expect(columnTopScore(column("priority", [card("a", 1, 40.4, null), card("b", 2, 89.6, 10)]))).toBe(90);
  });

  test("unranked cards are left out", () => {
    expect(columnTopScore(column("priority", [card("a", null, 99, 500), card("b", 1, 20, 5)]))).toBe(20);
  });
});
