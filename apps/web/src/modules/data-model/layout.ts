import type { Connection, DataModel } from "./model";

/** Sizes of a box, in the units of the drawing. */
export const BOX = { width: 230, head: 46, row: 22, foot: 6, rows: 12 } as const;
const GAP = { x: 90, y: 34 } as const;
/** How much wider than high the drawing should be. */
const SHAPE = 1.6;

export interface Box {
  id: string;
  x: number;
  y: number;
  height: number;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** All connections between two entities; the drawing shows them as one line. */
export interface Line {
  id: string;
  from: string;
  to: string;
  connections: readonly Connection[];
  path: string;
  /** The middle of the line, for its label. */
  middle: { x: number; y: number };
}

/** A box shows at most `BOX.rows` rows and then a line that says how many more there are. */
export const boxHeight = (fields: number): number =>
  fields === 0
    ? BOX.head
    : BOX.head + BOX.foot + (Math.min(fields, BOX.rows) + (fields > BOX.rows ? 1 : 0)) * BOX.row;

/**
 * Places the boxes in columns so that connected ones stand near each other. The same model always
 * gives the same drawing.
 */
export function placeBoxes(
  model: DataModel,
  rowsOf: (id: string) => number,
): ReadonlyMap<string, Box> {
  const ids = model.entities.map(({ id }) => id);
  const at = new Map(ids.map((id, index) => [id, index]));
  const count = ids.length;
  if (!count) return new Map();
  const heights = ids.map((id) => boxHeight(rowsOf(id)));
  const area = heights.reduce((sum, height) => sum + height + GAP.y, 0) * (BOX.width + GAP.x);
  const columns = Math.min(
    count,
    Math.max(1, Math.round(Math.sqrt(area * SHAPE) / (BOX.width + GAP.x))),
  );
  const rows = Math.ceil(count / columns);
  const neighbours = ids.map(() => new Set<number>());
  for (const { from, to } of model.connections) {
    const [a, b] = [at.get(from), at.get(to)];
    if (a === undefined || b === undefined || a === b) continue;
    neighbours[a]?.add(b);
    neighbours[b]?.add(a);
  }
  const degree = (node: number) => neighbours[node]?.size ?? 0;
  const distance = (a: number, b: number) =>
    Math.abs((a % columns) - (b % columns)) * 1.3 +
    Math.abs(Math.floor(a / columns) - Math.floor(b / columns));
  const centre = Math.floor(rows / 2) * columns + Math.floor(columns / 2);

  // Takes the box with the most neighbours on the sheet and puts it where they are nearest.
  const cellOf = new Array<number>(count).fill(-1);
  const free = new Set(Array.from({ length: columns * rows }, (_, cell) => cell));
  const waiting = new Set(ids.keys());
  const placed = new Array<number>(count).fill(0);
  const cost = (node: number, cell: number) => {
    let sum = distance(cell, centre) * 0.15;
    for (const other of neighbours[node] ?? []) {
      const place = cellOf[other] ?? -1;
      if (place >= 0) sum += distance(cell, place);
    }
    return sum;
  };
  while (waiting.size) {
    let next = -1;
    for (const node of waiting)
      if (
        next < 0 ||
        (placed[node] ?? 0) > (placed[next] ?? 0) ||
        (placed[node] === placed[next] && degree(node) > degree(next))
      )
        next = node;
    let best = -1;
    let least = Number.POSITIVE_INFINITY;
    for (const cell of free) {
      const price = cost(next, cell);
      if (price < least) [best, least] = [cell, price];
    }
    waiting.delete(next);
    free.delete(best);
    cellOf[next] = best;
    for (const other of neighbours[next] ?? []) placed[other] = (placed[other] ?? 0) + 1;
  }
  // The first boxes were placed before their neighbours were: trade places where that helps.
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let a = 0; a < count; a++)
      for (let b = a + 1; b < count; b++) {
        const [here, there] = [cellOf[a] ?? 0, cellOf[b] ?? 0];
        const before = cost(a, here) + cost(b, there);
        cellOf[a] = there;
        cellOf[b] = here;
        if (cost(a, there) + cost(b, here) < before - 0.001) changed = true;
        else [cellOf[a], cellOf[b]] = [here, there];
      }
    if (!changed) break;
  }

  const stacks = Array.from({ length: columns }, (): number[] => []);
  for (const node of [...ids.keys()].sort((a, b) => (cellOf[a] ?? 0) - (cellOf[b] ?? 0)))
    stacks[(cellOf[node] ?? 0) % columns]?.push(node);
  const total = (stack: readonly number[]) =>
    stack.reduce((sum, node) => sum + (heights[node] ?? 0) + GAP.y, -GAP.y);
  const tallest = Math.max(...stacks.map(total));
  const boxes = new Map<string, Box>();
  for (const [column, stack] of stacks.entries()) {
    let y = Math.round((tallest - total(stack)) / 2);
    for (const node of stack) {
      const [id, height] = [ids[node] as string, heights[node] as number];
      boxes.set(id, { id, x: column * (BOX.width + GAP.x), y, height });
      y += height + GAP.y;
    }
  }
  return boxes;
}

export function bounds(boxes: Iterable<Box>): Rect {
  let [left, top, right, bottom] = [0, 0, 0, 0];
  for (const { x, y, height } of boxes) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + BOX.width);
    bottom = Math.max(bottom, y + height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** One curve for each pair of entities, from side to side; the ends spread over the side. */
export function drawLines(
  connections: readonly Connection[],
  boxes: ReadonlyMap<string, Box>,
): Line[] {
  const pairs = new Map<string, Connection[]>();
  for (const connection of connections) {
    const { from, to } = connection;
    if (!boxes.has(from) || !boxes.has(to)) continue;
    const key = `${from}>${to}`;
    pairs.set(key, [...(pairs.get(key) ?? []), connection]);
  }
  type End = { line: string; box: Box; right: boolean; other: number; y: number };
  const sides = new Map<string, End[]>();
  const end = (line: string, box: Box, right: boolean, other: Box): End => {
    const made = { line, box, right, other: other.y + other.height / 2, y: 0 };
    const key = `${box.id}:${right}`;
    sides.set(key, [...(sides.get(key) ?? []), made]);
    return made;
  };
  const drawn = [...pairs].map(([id, list]) => {
    const { from, to } = list[0] as Connection;
    const [a, b] = [boxes.get(from) as Box, boxes.get(to) as Box];
    // Boxes of one column are joined on their right.
    const start = end(id, a, b.x >= a.x, b);
    const finish = end(id, b, b.x <= a.x, a);
    return { id, from, to, connections: list, start, finish };
  });
  for (const list of sides.values()) {
    list.sort((a, b) => a.other - b.other || (a.line < b.line ? -1 : 1));
    const box = (list[0] as End).box;
    for (const [index, item] of list.entries())
      item.y = box.y + (box.height * (index + 1)) / (list.length + 1);
  }
  return drawn.map(({ start, finish, ...line }) => {
    const x1 = start.box.x + (start.right ? BOX.width : 0);
    const x2 = finish.box.x + (finish.right ? BOX.width : 0);
    const bend = Math.min(160, Math.max(45, Math.abs(x2 - x1) / 2));
    const c1 = x1 + (start.right ? bend : -bend);
    const c2 = x2 + (finish.right ? bend : -bend);
    return {
      ...line,
      path: `M${x1} ${round(start.y)} C${c1} ${round(start.y)} ${c2} ${round(finish.y)} ${x2} ${round(finish.y)}`,
      middle: {
        x: (x1 + 3 * c1 + 3 * c2 + x2) / 8,
        y: (start.y + finish.y) / 2,
      },
    };
  });
}
const round = (value: number) => Math.round(value * 10) / 10;

export interface View {
  x: number;
  y: number;
  scale: number;
}
export const SCALE = { min: 0.1, max: 2, names: 0.45 } as const;
const clamp = (scale: number) => Math.min(SCALE.max, Math.max(SCALE.min, scale));

/** Zooms so that the point `at` of the window stays where it is. */
export function zoomed(view: View, factor: number, at: { x: number; y: number }): View {
  const scale = clamp(view.scale * factor);
  const ratio = scale / view.scale;
  return { scale, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
}
export type Size = { width: number; height: number };
/** Shows the whole rectangle, never larger than its natural size. */
export function fitted(area: Rect, window: Size): View {
  const room = 32;
  const scale = clamp(
    Math.min(
      1,
      (window.width - room) / Math.max(area.width, 1),
      (window.height - room) / Math.max(area.height, 1),
    ),
  );
  return {
    scale,
    x: (window.width - area.width * scale) / 2 - area.x * scale,
    y: (window.height - area.height * scale) / 2 - area.y * scale,
  };
}
export const centred = (box: Box, window: Size, scale: number): View => ({
  scale,
  x: window.width / 2 - (box.x + BOX.width / 2) * scale,
  y: window.height / 2 - (box.y + box.height / 2) * scale,
});
export const isInView = (box: Box, view: View, window: Size, margin = 0): boolean => {
  const left = box.x * view.scale + view.x;
  const top = box.y * view.scale + view.y;
  return (
    left < window.width + margin &&
    top < window.height + margin &&
    left + BOX.width * view.scale > -margin &&
    top + box.height * view.scale > -margin
  );
};

/** The nearest box in the direction of an arrow key; sideways distance counts double. */
export function boxTowards(
  boxes: Iterable<Box>,
  from: Box,
  direction: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
): Box | null {
  const across = direction === "ArrowLeft" || direction === "ArrowRight";
  const sign = direction === "ArrowRight" || direction === "ArrowDown" ? 1 : -1;
  let best: Box | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const box of boxes) {
    const dx = box.x - from.x;
    const dy = box.y + box.height / 2 - (from.y + from.height / 2);
    const [ahead, aside] = across ? [dx * sign, dy] : [dy * sign, dx];
    if (box.id === from.id || ahead <= 0) continue;
    const length = ahead + Math.abs(aside) * 2;
    if (length < least) [best, least] = [box, length];
  }
  return best;
}
