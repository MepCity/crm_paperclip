import { describe, expect, it } from "vitest";
import type { ScriptSight } from "./frame";
import { told } from "./outside";

const field = (value: unknown) => ({
  label: "x",
  type: "text",
  value,
  required: false,
  readOnly: false,
});
const sight = (info: Record<string, unknown>): ScriptSight => ({
  can: ["set"],
  info,
  fields: { City: field("İzmir"), Pulse: field(61) },
});
const kept = { fields: ["Pulse"], records: ["2"] };

describe("what a script is told", () => {
  it("is everything while nothing is kept back", () => {
    const page = sight({ recordId: "2" });
    expect(told(page, { field: "Pulse" }, { fields: [], records: [] })?.sight).toBe(page);
  });

  it("lacks the fields that are kept back, in the page and in the event", () => {
    const answer = told(sight({ recordId: "1" }), { changes: { City: "Ankara", Pulse: 90 } }, kept);
    expect(Object.keys(answer?.sight.fields ?? {})).toEqual(["City"]);
    expect(answer?.detail).toEqual({ changes: { City: "Ankara" } });
    expect(JSON.stringify(answer)).not.toMatch(/61|90/);
  });

  it("is nothing about a field that is kept back or a record that is stopped", () => {
    expect(told(sight({}), { field: "Pulse", value: 90, oldValue: 61 }, kept)).toBeNull();
    expect(told(sight({ recordId: "2" }), undefined, kept)).toBeNull();
  });

  it("leaves rows out of a list", () => {
    const rows = [
      { id: "1", City: "İzmir", Pulse: 61 },
      { id: "2", City: "Bursa", Pulse: 70 },
    ];
    expect(told(sight({ records: rows }), undefined, kept)?.sight.info.records).toEqual([
      { id: "1", City: "İzmir" },
    ]);
  });
});
