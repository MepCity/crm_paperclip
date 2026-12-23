import { describe, expect, it } from "vitest";
import {
  equalBorders,
  LABEL_HEIGHT,
  type LabelPoint,
  type PlaneBorders,
  placeLabels,
  zoneOf,
  zoneSpan,
} from "./plane";

const borders: PlaneBorders = { x: [10, 20, 30], y: [100, 200, 300] };

describe("zones", () => {
  it("needs both values for a good zone", () => {
    const zone = (x: number, y: number) => zoneOf({ x, y }, borders, []);
    expect([zone(35, 350), zone(30, 300)]).toEqual([1, 1]);
    expect([zone(35, 299), zone(5, 900), zone(0, 0)]).toEqual([2, 4, 4]);
    expect(zone(20, 250)).toBe(2);
  });

  it("turns an axis around where less is better", () => {
    const zone = (x: number, y: number) => zoneOf({ x, y }, borders, ["x"]);
    expect([zone(5, 300), zone(10, 300), zone(29, 300), zone(30, 300)]).toEqual([1, 2, 3, 4]);
    // The drawn areas say the same.
    expect(zoneSpan(1, borders.x, true)).toEqual({ from: null, to: 10 });
    expect(zoneSpan(3, borders.x, true)).toEqual({ from: null, to: 30 });
    expect(zoneSpan(1, borders.y, false)).toEqual({ from: 300, to: null });
    expect(zoneSpan(3, borders.y, false)).toEqual({ from: 100, to: null });
    expect(zoneSpan(4, borders.y, false)).toEqual({ from: null, to: null });
  });

  it("divides what the axis shows into equal parts", () => {
    expect(equalBorders([0, 50, 100], 2)).toEqual([50]);
    expect(equalBorders([-100, 0, 100, 200, 300], 4)).toEqual([0, 100, 200]);
  });
});

describe("names beside dots", () => {
  const size = { width: 400, height: 200 };
  const point = (x: number, y: number, width = 60): LabelPoint => ({ x, y, r: 6, width });
  const boxes = (points: readonly LabelPoint[]) =>
    placeLabels(points, size).map(
      (place, index) =>
        place && { x: place.x, y: place.y, w: points[index]?.width ?? 0, h: LABEL_HEIGHT },
    );

  it("keeps the names of a crowd apart from each other and from the dots", () => {
    const crowd = [
      ...Array.from({ length: 9 }, (_, index) => point(200 + (index % 3) * 9, 90 + index * 2)),
      point(396, 3),
      point(2, 198),
    ];
    const placed = boxes(crowd);
    const shown = placed.filter((box) => box !== null);
    expect(shown.length).toBeGreaterThan(8);
    for (const [index, box] of shown.entries()) {
      expect(box.x >= 0 && box.x + box.w <= 400 && box.y >= 0 && box.y + box.h <= 200).toBe(true);
      const others = [
        ...shown.slice(index + 1),
        ...crowd.map(({ x, y, r }) => ({ x: x - r, y: y - r, w: 2 * r, h: 2 * r })),
      ];
      for (const other of others)
        expect(
          box.x < other.x + other.w &&
            other.x < box.x + box.w &&
            box.y < other.y + other.h &&
            other.y < box.y + box.h,
        ).toBe(false);
    }
  });

  it("puts a lone name right beside its dot and leaves one out rather than covering another", () => {
    expect(placeLabels([point(50, 50)], size)).toEqual([{ x: 59, y: 43, leader: false }]);
    const same = Array.from({ length: 60 }, () => point(200, 100));
    const placed = placeLabels(same, size);
    expect(placed.some((place) => place === null)).toBe(true);
    expect(placed.some((place) => place?.leader)).toBe(true);
  });
});
