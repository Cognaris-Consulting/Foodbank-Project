// "Which column is which?": the choices offered, the starting guesses, and what is sent to PUT /column-map.
// Invented headings and values only.
import { describe, expect, test } from "vitest";
import type { ColumnQuestion } from "@/types";
import { NOT_IN_FILE, columnChoices, columnFields, columnProblem, startingChoices, toMapping } from "./columns";

const question: ColumnQuestion = {
  fileName: "export.csv",
  signature: "amt|dateofgift|name|ref|type",
  headings: ["Ref", "Name", "Date of gift", "Amt", "Type", ""],
  sampleRows: [
    ["X-1", "Pat Example", "1/5/2026", "$25.00", "Cash", ""],
    ["X-2", "Sam Sample", "2/9/2026", "$100.00", "Check", ""],
  ],
  missing: ["constituent_id", "gift_date", "amount"],
  labels: { constituent_id: "Donor ID", gift_date: "Gift date", amount: "Gift amount" },
  guesses: { gift_date: "Date of gift", amount: "Amt", constituent_id: "Ref", display_name: "Name", gift_type: "Not here" },
};

describe("which column is which", () => {
  test("asks for each missing field, then the donor's name and the gift type if the file has them", () => {
    expect(columnFields(question)).toEqual([
      { field: "constituent_id", label: "Donor ID", required: true },
      { field: "gift_date", label: "Gift date", required: true },
      { field: "amount", label: "Gift amount", required: true },
      { field: "display_name", label: "Donor name", required: false },
      { field: "gift_type", label: "Gift type", required: false },
    ]);
  });
  test("offers the file's own headings with the first values beside each, blank headings left out", () => {
    expect(columnChoices(question)).toEqual([
      { heading: "Ref", examples: "X-1, X-2" },
      { heading: "Name", examples: "Pat Example, Sam Sample" },
      { heading: "Date of gift", examples: "1/5/2026, 2/9/2026" },
      { heading: "Amt", examples: "$25.00, $100.00" },
      { heading: "Type", examples: "Cash, Check" },
    ]);
  });
  test("starts on the back end's guesses, dropping any guess that is not a heading in the file", () => {
    expect(startingChoices(question)).toEqual({ constituent_id: "Ref", gift_date: "Date of gift", amount: "Amt", display_name: "Name" });
  });
  test("every required field needs a column, and no column twice", () => {
    expect(columnProblem(question, { gift_date: "Date of gift" })).toBe("Choose a column for donor ID and gift amount.");
    expect(columnProblem(question, { constituent_id: "Ref", gift_date: "Date of gift", amount: "Date of gift" })).toMatch(/chosen for both gift date and gift amount/);
    expect(columnProblem(question, startingChoices(question))).toBeNull();
  });
  test("sends { field: heading }, without the fields left as not in this file", () => {
    expect(toMapping({ constituent_id: "Ref", gift_date: "Date of gift", amount: "Amt", gift_type: NOT_IN_FILE, display_name: undefined })).toEqual({
      constituent_id: "Ref",
      gift_date: "Date of gift",
      amount: "Amt",
    });
  });
});
