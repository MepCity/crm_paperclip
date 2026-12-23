import { describe, expect, it } from "vitest";
import { circuitProblems } from "./check";
import { caseHolds, isPath, readPath, writePath } from "./data";
import {
  type CircuitDefinition,
  type CircuitState,
  circuitDefinitionSchema,
  emptyCircuit,
  linesOf,
  withLine,
} from "./model";

describe("paths into the data", () => {
  const data = { order: { lines: [{ amount: 5 }], name: "Ada" } };
  it("reads and writes values without touching the rest", () => {
    expect(readPath(data, "$")).toBe(data);
    expect(readPath(data, "$.order.lines[0].amount")).toBe(5);
    expect(readPath(data, "$.order.lines[3].amount")).toBeUndefined();
    expect(readPath(data, "$.order.constructor")).toBeUndefined();
    expect(writePath(data, "$.order.total", 9)).toEqual({ order: { ...data.order, total: 9 } });
    expect(writePath("text", "$.a.b", 1)).toEqual({ a: { b: 1 } });
    expect(writePath(data, "$", 1)).toBe(1);
    expect(data.order).not.toHaveProperty("total");
  });
  it("knows a path when it sees one", () => {
    for (const path of ["$", "$.sipariş.tutar", "$.lines[0]"]) expect(isPath(path)).toBe(true);
    for (const path of ["", "a.b", "$.", "$.a b", "$.__proto__.x", "$[x]"])
      expect(isPath(path)).toBe(false);
  });
});

describe("conditions of a branch", () => {
  const holds = (
    value: unknown,
    comparator: Parameters<typeof caseHolds>[1]["conditions"][number]["comparator"],
    wanted = "",
  ) =>
    caseHolds(
      { value },
      {
        id: "c",
        match: "all",
        conditions: [{ path: "$.value", comparator, value: wanted }],
        to: null,
      },
    );
  it("compares numbers as numbers and the rest as text", () => {
    expect(holds(9, "less_than", "10")).toBe(true);
    expect(holds("2026-12-01", "less_than", "2026-12-02")).toBe(true);
    expect(holds(9, "equal", "9.0")).toBe(true);
    expect(holds(9, "greater_than", "ten")).toBe(false);
    expect(holds(true, "equal", "true")).toBe(true);
  });
  it("treats what is missing as empty", () => {
    expect(holds(undefined, "is_empty")).toBe(true);
    expect(holds([], "is_empty")).toBe(true);
    expect(holds(0, "is_empty")).toBe(false);
    expect(holds(undefined, "less_than", "5")).toBe(false);
    expect(holds(["a", "b"], "contains", "b")).toBe(true);
    expect(holds("abc", "ends_with", "bc")).toBe(true);
  });
});

const pass = (id: string, to: string | null = null): CircuitState => ({
  ...(emptyCircuit(id).states[0] as Extract<CircuitState, { kind: "pass" }>),
  id,
  to,
});
const parallel = (starts: (string | null)[], to: string | null): CircuitState => ({
  kind: "parallel",
  id: "split",
  name: "split",
  x: 0,
  y: 0,
  paths: starts.map((start, index) => ({ id: `p${index}`, start })),
  inputPath: "$",
  resultPath: "$",
  outputPath: "$",
  to,
  onFailure: { retries: 0, delaySeconds: 10, fallback: null },
});
const problems = (states: CircuitState[], start: string | null = states[0]?.id ?? null) =>
  circuitProblems(
    { start, states },
    {
      functionOf: (id) => (id === "f" ? [{ name: "days", type: "number", value: 1 }] : undefined),
      circuitExists: () => false,
      moduleExists: () => false,
      admin: false,
    },
  );

describe("what stands in the way of a circuit", () => {
  it("lets a new circuit through and wants a start, single names and real targets", () => {
    expect(problems([pass("a")])).toEqual({});
    expect(problems([pass("a")], null)).toEqual({ start: ["start"] });
    expect(problems([pass("a", "gone"), { ...pass("b"), name: "a" }])).toEqual({
      "states.0": ["repeated_name", "target"],
      "states.1": ["repeated_name"],
    });
  });
  it("keeps the states of parallel paths apart, and lets a loop lead back", () => {
    expect(problems([parallel(["a", "b"], "c"), pass("a"), pass("b"), pass("c")])).toEqual({});
    const shared = { "states.0": ["path_shared"] };
    expect(
      problems([parallel(["a", "b"], null), pass("a", "c"), pass("b", "c"), pass("c")]),
    ).toEqual(shared);
    expect(problems([parallel(["a", "b"], "c"), pass("a", "c"), pass("b"), pass("c")])).toEqual(
      shared,
    );
    expect(problems([parallel(["a", null], null), pass("a")])).toEqual({
      "states.0": ["path_start"],
    });
    expect(problems([pass("a", "b"), pass("b", "a")])).toEqual({});
  });
  it("asks for an administrator and fitting values where a function runs", () => {
    const state: CircuitState = {
      ...parallel([], null),
      kind: "function",
      functionId: "f",
      arguments: [{ name: "days", from: { kind: "value", value: "many" } }],
    } as CircuitState;
    expect(problems([state])).toEqual({ "states.0": ["function_arguments", "function_admin"] });
  });
});

it("changes one line of a state at a time", () => {
  const split = parallel(["a", "b"], "c");
  const next = withLine(withLine(split, "p1", "x"), "failure", "y");
  expect(linesOf(next).map(({ id, to }) => [id, to])).toEqual([
    ["p0", "a"],
    ["p1", "x"],
    ["next", "c"],
    ["failure", "y"],
  ]);
});

it("reads a circuit written by hand and fills in what was left out", () => {
  const written = {
    start: "a",
    states: [{ kind: "pass", id: "a", name: "A", x: 0, y: 0, to: null }],
  };
  const read: CircuitDefinition = circuitDefinitionSchema.parse(written);
  expect(read.states[0]).toMatchObject({ inputPath: "$", resultPath: "$", outputPath: "$" });
  expect(
    circuitDefinitionSchema.safeParse({
      ...written,
      states: [...written.states, written.states[0]],
    }).success,
  ).toBe(false);
});
