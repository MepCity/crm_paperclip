import { expect, test } from "vitest";
import { viewTabs } from "./view-tabs";

const view = (id: string, tab?: "pinned" | "open" | "closed", at = 0) => ({
  id,
  name: `View ${id}`,
  ...(tab ? { tab, tabAt: new Date(at).toISOString() } : {}),
});

test("orders tabs by when they got there and the closed ones the other way round", () => {
  const views = [
    view("a", "open", 5),
    view("b", "pinned", 9),
    view("c", "open", 2),
    view("d", "pinned", 1),
    ...[1, 2, 3, 4, 5, 6].map((at) => view(`x${at}`, "closed", at)),
    view("e"),
  ];
  expect(viewTabs(views)).toEqual({
    pinned: ["d", "b"],
    open: ["c", "a"],
    closed: ["x6", "x5", "x4", "x3", "x2"],
  });
});

test("keeps a ready-made pin only until the person decides about that view", () => {
  expect(viewTabs([view("a"), view("b", "pinned")], ["View a"]).pinned).toEqual(["a", "b"]);
  expect(viewTabs([view("a", "open")], ["View a"])).toEqual({
    pinned: [],
    open: ["a"],
    closed: [],
  });
});
