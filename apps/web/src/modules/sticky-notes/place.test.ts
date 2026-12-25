import { expect, it } from "vitest";
import {
  BAR_HEIGHT,
  type Box,
  fit,
  type LaidOutNote,
  layoutNotes,
  placeOfNew,
  step,
} from "./place";

const room = { width: 1200, height: 700 };

function assertNoOverlapAndInside(
  notes: readonly LaidOutNote[],
  boxes: Map<string, Box>,
  target: { width: number; height: number },
  checkVertical = true,
) {
  const rects = notes.map((note) => {
    const box = boxes.get(note.id);
    if (!box) throw new Error(`Missing box for ${note.id}`);
    return {
      id: note.id,
      x: box.x,
      y: box.y,
      width: box.width,
      height: note.minimized ? BAR_HEIGHT : box.height,
    };
  });
  for (const rect of rects) {
    expect(rect.x, `${rect.id} left`).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width, `${rect.id} right`).toBeLessThanOrEqual(target.width);
    expect(rect.y, `${rect.id} top`).toBeGreaterThanOrEqual(0);
    if (checkVertical) {
      expect(rect.y + rect.height, `${rect.id} bottom`).toBeLessThanOrEqual(target.height);
    }
  }
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      if (!a || !b) continue;
      const hit =
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(hit, `${a.id} overlaps ${b.id}`).toBe(false);
    }
  }
}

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

it("preserves deliberate overlap in a wide window when every note fits at its saved box", () => {
  const overlapping: LaidOutNote[] = [
    { id: "a", x: 100, y: 100, width: 300, height: 260 },
    { id: "b", x: 180, y: 140, width: 300, height: 260 },
  ];
  const boxes = layoutNotes(overlapping, { width: 1280, height: 720 });
  expect(boxes.get("a")).toEqual({ x: 100, y: 100, width: 300, height: 260 });
  expect(boxes.get("b")).toEqual({ x: 180, y: 140, width: 300, height: 260 });
});

it.each([
  { width: 360, height: 640 },
  { width: 768, height: 720 },
  { width: 1280, height: 720 },
])(
  "lays out multiple notes without overlap or leaving the screen at $width x $height",
  (viewport) => {
    const desktopNotes: LaidOutNote[] = [
      { id: "n1", x: 24, y: 24, width: 300, height: 260 },
      { id: "n2", x: 348, y: 24, width: 300, height: 260 },
      { id: "n3", x: 672, y: 24, width: 300, height: 260 },
    ];
    const boxes = layoutNotes(desktopNotes, viewport);
    assertNoOverlapAndInside(desktopNotes, boxes, viewport);

    if (viewport.width === 1280) {
      expect(boxes.get("n1")).toEqual({ x: 24, y: 24, width: 300, height: 260 });
      expect(boxes.get("n2")).toEqual({ x: 348, y: 24, width: 300, height: 260 });
      expect(boxes.get("n3")).toEqual({ x: 672, y: 24, width: 300, height: 260 });
    }
  },
);

it("reflows notes when at least one does not fit at 360, 768 and 1280 px without overlap", () => {
  const wideNotes: LaidOutNote[] = [
    { id: "w1", x: 24, y: 24, width: 420, height: 260 },
    { id: "w2", x: 468, y: 24, width: 420, height: 260 },
    { id: "w3", x: 912, y: 24, width: 420, height: 260 },
    { id: "w4", x: 1356, y: 24, width: 420, height: 260 },
  ];
  assertNoOverlapAndInside(wideNotes, layoutNotes(wideNotes, { width: 768, height: 720 }), {
    width: 768,
    height: 720,
  });
  assertNoOverlapAndInside(wideNotes, layoutNotes(wideNotes, { width: 1280, height: 720 }), {
    width: 1280,
    height: 720,
  });
  assertNoOverlapAndInside(
    wideNotes,
    layoutNotes(wideNotes, { width: 360, height: 640 }),
    { width: 360, height: 640 },
    false,
  );
});
