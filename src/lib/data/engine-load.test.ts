// Loading an export through the engine, and saving "which column is which". The engine is stood in for by a
// fake fetch, so nothing runs; invented values only.
import { afterEach, describe, expect, test, vi } from "vitest";
import { engineLoad, engineSaveColumnMap } from "./engine";

const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

afterEach(() => vi.unstubAllGlobals());

describe("engineLoad", () => {
  const file = new File(["constituent_id,gift_date,amount\nX1,2026-01-05,25\n"], "export.csv", { type: "text/csv" });

  test("ok: the engine's answer, data and all", async () => {
    vi.stubGlobal("fetch", vi.fn(() => answer(200, { fileCheck: { ok: true }, data: { donors: [] } })));
    const loaded = await engineLoad([file], { asOf: "today" });
    expect(loaded.kind).toBe("ok");
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toMatch(/\/analyze$/);
    const form = (init as RequestInit).body as FormData;
    expect(form.getAll("files")).toHaveLength(1);
    expect(JSON.parse(String(form.get("settings")))).toEqual({ asOf: "today" });
  });

  test("refused: the engine's own plain-words reason", async () => {
    vi.stubGlobal("fetch", vi.fn(() => answer(413, { detail: "A file is larger than 20 MB." })));
    expect(await engineLoad([file])).toEqual({ kind: "refused", message: "A file is larger than 20 MB." });
  });

  test("off: the engine did not answer", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    expect(await engineLoad([file])).toEqual({ kind: "off" });
  });
});

describe("engineSaveColumnMap", () => {
  test("sends { signature, mapping } to PUT /column-map", async () => {
    vi.stubGlobal("fetch", vi.fn(() => answer(200, {})));
    expect(await engineSaveColumnMap("amt|ref", { constituent_id: "Ref", amount: "Amt" })).toEqual({ ok: true });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toMatch(/\/column-map$/);
    expect((init as RequestInit).method).toBe("PUT");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ signature: "amt|ref", mapping: { constituent_id: "Ref", amount: "Amt" } });
  });

  test("a refusal comes back in the engine's words; a missing endpoint in plain words", async () => {
    vi.stubGlobal("fetch", vi.fn(() => answer(400, { detail: 'The column "Amt" was chosen twice.' })));
    expect(await engineSaveColumnMap("amt|ref", { amount: "Amt" })).toEqual({ ok: false, message: 'The column "Amt" was chosen twice.' });
    vi.stubGlobal("fetch", vi.fn(() => answer(404, { detail: "Not Found" })));
    expect(await engineSaveColumnMap("amt|ref", { amount: "Amt" })).toMatchObject({ ok: false, message: expect.stringMatching(/cannot save column choices yet/) });
  });
});
