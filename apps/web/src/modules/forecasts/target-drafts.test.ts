import type { ForecastNode } from "@crm/core/forecasts/tree";
import { expect, it } from "vitest";
import { changedTargets, hasMismatch, peerDrafts, withDrafts } from "./target-drafts";

const node = (
  id: string,
  kind: ForecastNode["kind"],
  amount: number | null,
  children: ForecastNode[] = [],
): ForecastNode => ({
  id,
  kind,
  name: id,
  figures: {},
  target: { amount, proposed: null, status: null },
  split: null,
  children,
  editable: true,
  own: false,
});
const root = node("company", "company", 100, [
  node("a", "user", 40),
  node("r", "role", 60, [node("b", "user", 10), node("c", "user", null)]),
]);

it("compares every typed target with the sum below it", () => {
  expect(hasMismatch(withDrafts(root, {}, "top_down"))).toBe(true);
  expect(hasMismatch(withDrafts(root, { c: 50 }, "top_down"))).toBe(false);
  const typed = withDrafts(root, { c: 0.1, b: 0.2, r: 0.3, company: 40.3 }, "top_down");
  expect(typed.split).toBe(40.3);
  expect(hasMismatch(typed)).toBe(false);
});

it("adds the targets of people up when they come from below", () => {
  const tree = withDrafts(root, { c: 5 }, "bottom_up");
  expect(tree.target.amount).toBe(55);
  expect(tree.children[1]?.target.amount).toBe(15);
  expect(hasMismatch(tree)).toBe(false);
});

it("sends only what changed, and nothing while a target is not a number", () => {
  expect(changedTargets(root, { a: 40, b: null, c: 7 })).toEqual({ b: null, c: 7 });
  expect(changedTargets(root, { a: "x" })).toBeNull();
});

it("copies a target to the rows of the same kind beside it", () => {
  expect(peerDrafts(root, "b", 9)).toEqual({ b: 9, c: 9 });
  expect(peerDrafts(root, "a", 9)).toEqual({ a: 9 });
});
