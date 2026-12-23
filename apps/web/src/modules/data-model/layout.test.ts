import { describe, expect, it } from "vitest";
import {
  BOX,
  bounds,
  boxTowards,
  centred,
  drawLines,
  fitted,
  isInView,
  placeBoxes,
  zoomed,
} from "./layout";
import type { Connection, DataModel, Entity } from "./model";

const entity = (id: string): Entity => ({
  ...{ id, kind: "system", module: id, apiName: id, field: null, fields: [], hidden: false },
});
const connection = (from: string, to: string): Connection => ({
  ...{ id: `${from}:${to}`, kind: "lookup", from, to, field: null, lists: [] },
});
/** Hubs that many others name, chains and loners, as in a real organization. */
function large(count: number): DataModel {
  const id = (index: number) => `M${index}`;
  return {
    entities: Array.from({ length: count }, (_, index) => entity(id(index))),
    connections: Array.from({ length: count }, (_, index) => [
      ...(index > 3 && index % 7 ? [connection(id(index), id(index % 4))] : []),
      ...(index % 5 === 1 ? [connection(id(index), id((index * 3) % count))] : []),
    ]).flat(),
  };
}

describe("the drawing of a data model", () => {
  it("places 60 and 260 entities without an overlap, in a wide sheet, and quickly", () => {
    for (const [count, limit] of [
      [60, 500],
      [260, 5000],
    ] as const) {
      const start = performance.now();
      const boxes = [...placeBoxes(large(count), (id) => Number(id.slice(1)) % 20).values()];
      expect(performance.now() - start).toBeLessThan(limit);
      expect(boxes).toHaveLength(count);
      for (const [index, a] of boxes.entries())
        for (const b of boxes.slice(index + 1))
          expect(
            a.x + BOX.width <= b.x ||
              b.x + BOX.width <= a.x ||
              a.y + a.height <= b.y ||
              b.y + b.height <= a.y,
            `${a.id} and ${b.id}`,
          ).toBe(true);
      const { width, height } = bounds(boxes);
      expect(width / height).toBeGreaterThan(0.8);
      expect(width / height).toBeLessThan(3.5);
    }
  });

  it("puts connected entities nearer than others and never changes its mind", () => {
    const model = large(60);
    const boxes = placeBoxes(model, () => 3);
    const length = (a: string, b: string) => {
      const [from, to] = [boxes.get(a), boxes.get(b)];
      return from && to ? Math.hypot(from.x - to.x, from.y - to.y) : 0;
    };
    const mean = (all: readonly number[]) => all.reduce((sum, one) => sum + one, 0) / all.length;
    const joined = mean(model.connections.map(({ from, to }) => length(from, to)));
    const any = mean(model.entities.flatMap((a) => model.entities.map((b) => length(a.id, b.id))));
    expect(joined).toBeLessThan(any * 0.8);
    expect([...placeBoxes(model, () => 3)]).toEqual([...boxes]);
  });

  it("draws one line for two entities, however many fields join them", () => {
    const model = { ...large(3), connections: [] };
    const boxes = placeBoxes(model, () => 0);
    const twice = { ...connection("M0", "M1"), id: "second" };
    const lines = drawLines([connection("M0", "M1"), twice, connection("M2", "M2")], boxes);
    expect(lines.map(({ connections }) => connections.length)).toEqual([2, 1]);
    expect(lines.every(({ path }) => !path.includes("NaN"))).toBe(true);
    expect(drawLines([connection("M0", "Gone")], boxes)).toEqual([]);
  });

  it("zooms around a point, fits and centres", () => {
    const view = { x: 10, y: 20, scale: 1 };
    const near = zoomed(view, 2, { x: 110, y: 120 });
    expect((110 - near.x) / near.scale).toBe(100);
    expect(zoomed(view, 1000, { x: 0, y: 0 }).scale).toBe(2);
    const window = { width: 1000, height: 600 };
    const boxes = [...placeBoxes(large(60), () => 5).values()];
    const whole = fitted(bounds(boxes), window);
    expect(boxes.every((box) => isInView(box, whole, window))).toBe(true);
    const [first, last] = [boxes[0], boxes.at(-1)];
    if (!first || !last) throw new Error("No boxes");
    expect(isInView(first, centred(first, window, 1), window)).toBe(true);
    expect(isInView({ ...last, x: 5000 }, centred(first, window, 1), window)).toBe(false);
  });

  it("goes to the box an arrow key points at", () => {
    const box = (id: string, x: number, y: number) => ({ id, x, y, height: 40 });
    const all = [box("a", 0, 0), box("b", 300, 10), box("c", 300, 400), box("d", 0, 90)];
    const from = all[0] as (typeof all)[number];
    expect(boxTowards(all, from, "ArrowRight")?.id).toBe("b");
    expect(boxTowards(all, from, "ArrowDown")?.id).toBe("d");
    expect(boxTowards(all, from, "ArrowLeft")).toBeNull();
  });
});
