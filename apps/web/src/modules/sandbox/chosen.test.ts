import { describe, expect, it } from "vitest";
import { chooseChange, deployable } from "./chosen";

const change = (id: string, needs: string[] = [], allowed = true, stopped = false) => ({
  id,
  needs,
  allowed,
  obstacles: stopped ? [{ reason: "record" as const, items: [] }] : [],
});
const changes = [
  change("field"),
  change("layout", ["field"]),
  change("rule", ["layout"]),
  change("secret", [], false),
  change("button", ["secret"]),
  change("report", [], true, true),
];

describe("choice of changes", () => {
  it("offers nothing that needs a change the person may not deploy", () => {
    expect([...deployable(changes)]).toEqual(["field", "layout", "rule"]);
  });
  it("takes along what a change needs", () => {
    expect(chooseChange(changes, new Set(), "rule", true)).toEqual(
      new Set(["rule", "layout", "field"]),
    );
  });
  it("drops what needs the change that is left out", () => {
    const all = new Set(["field", "layout", "rule"]);
    expect(chooseChange(changes, all, "layout", false)).toEqual(new Set(["field"]));
    expect(chooseChange(changes, all, "field", false)).toEqual(new Set());
  });
  it("ends when two changes need each other", () => {
    const pair = [change("a", ["b"]), change("b", ["a"])];
    expect([...deployable(pair)]).toEqual(["a", "b"]);
    expect(chooseChange(pair, new Set(), "a", true)).toEqual(new Set(["a", "b"]));
  });
});
