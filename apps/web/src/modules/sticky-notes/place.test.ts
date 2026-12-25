import { expect, it } from "vitest";
import { fit, placeOfNew, step } from "./place";

const room = { width: 1200, height: 700 };

it("keeps a note inside a window smaller than the one it was placed in", () => {
  expect(fit({ x: 1100, y: 690, width: 300, height: 260 }, room)).toEqual({
    x: 900,
    y: 440,
    width: 300,
    height: 260,
  });
  expect(fit({ x: 900, y: 500, width: 600, height: 600 }, { width: 360, height: 500 })).toEqual({
    x: 0,
    y: 0,
    width: 360,
    height: 500,
  });
});

it("puts new notes at the left, below each other, then beside, and moves them by keys", () => {
  const first = placeOfNew([], room);
  expect(first).toMatchObject({ x: 24, y: 24 });
  const second = placeOfNew([first], room);
  expect(second).toMatchObject({ x: 24, y: 308 });
  expect(placeOfNew([{ ...first, minimized: true }], room)).toMatchObject({ x: 24, y: 82 });
  expect(placeOfNew([first, second], room)).toMatchObject({ x: 348, y: 24 });
  expect(fit(placeOfNew([], { width: 280, height: 200 }), room).x).toBe(0);
  expect(step("ArrowLeft", false)).toEqual({ x: -10, y: 0 });
  expect(step("ArrowDown", true)).toEqual({ x: 0, y: 50 });
  expect(step("a", false)).toBeNull();
});
