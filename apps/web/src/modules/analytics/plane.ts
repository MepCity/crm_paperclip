/** Geometry of quadrants and zones, apart from drawing so that it can be checked by hand. */

/** Round axis steps around the data, always including zero. */
export function axisTicks(amounts: readonly number[]): number[] {
  const low = Math.min(0, ...amounts);
  const high = Math.max(0, ...amounts);
  const span = high - low || 1;
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = ([1, 2, 5, 10].find((factor) => factor * power * 4 >= span) ?? 10) * power;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
  return Array.from({ length: last - first + 1 }, (_, index) =>
    Number(((first + index) * step).toPrecision(12)),
  );
}

/** Borders that divide what the axis shows into equal parts. */
export function equalBorders(ticks: readonly number[], parts: number): number[] {
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 1;
  return Array.from({ length: parts - 1 }, (_, index) =>
    Number((low + ((high - low) * (index + 1)) / parts).toPrecision(12)),
  );
}

export const ZONES = 4;
/** How many borders a value has reached, counted from the bad end of the axis. */
const reached = (value: number, borders: readonly number[], less: boolean) => {
  const passed = borders.filter((border) => value >= border).length;
  return less ? borders.length - passed : passed;
};
export interface PlaneBorders {
  x: readonly number[];
  y: readonly number[];
}
/** 1 is the best zone. Both values must reach it: the worse one of the two decides. */
export const zoneOf = (
  point: { x: number; y: number },
  borders: PlaneBorders,
  less: readonly ("x" | "y")[],
) =>
  ZONES -
  Math.min(
    reached(point.x, borders.x, less.includes("x")),
    reached(point.y, borders.y, less.includes("y")),
  );
/** Where a zone begins and ends on one axis; null: at the end of the axis. */
export function zoneSpan(zone: number, borders: readonly number[], less: boolean) {
  const level = ZONES - zone;
  if (level === 0) return { from: null, to: null };
  return less
    ? { from: null, to: borders[borders.length - level] ?? null }
    : { from: borders[level - 1] ?? null, to: null };
}

export interface LabelPoint {
  x: number;
  y: number;
  /** Radius of the dot. */
  r: number;
  /** Width of the name. */
  width: number;
}
export interface LabelPlace {
  x: number;
  y: number;
  /** Too far from its dot to belong to it without a line. */
  leader: boolean;
}
export const LABEL_HEIGHT = 14;
const GAP = 3;
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Places names beside their dots so that no name covers another name or a dot. Null: there is
 * no room near the dot, and an unreadable name would be worse than none.
 */
export function placeLabels(
  points: readonly LabelPoint[],
  size: { width: number; height: number },
): (LabelPlace | null)[] {
  const dots = points.map(({ x, y, r }): Box => ({ x: x - r, y: y - r, w: 2 * r, h: 2 * r }));
  const taken: Box[] = [];
  return points.map(({ x, y, r, width }) => {
    for (const away of [0, 12, 24, 38, 54]) {
      const side = r + GAP + away * 0.6;
      const rise = r + GAP + away;
      const middle = -LABEL_HEIGHT / 2;
      const places = [
        { dx: side, dy: middle },
        { dx: -side - width, dy: middle },
        { dx: -width / 2, dy: -rise - LABEL_HEIGHT },
        { dx: -width / 2, dy: rise },
        { dx: side, dy: -rise - LABEL_HEIGHT },
        { dx: side, dy: rise },
        { dx: -side - width, dy: -rise - LABEL_HEIGHT },
        { dx: -side - width, dy: rise },
      ];
      for (const { dx, dy } of places) {
        const box = { x: x + dx, y: y + dy, w: width, h: LABEL_HEIGHT };
        const inside =
          box.x >= 0 && box.y >= 0 && box.x + box.w <= size.width && box.y + box.h <= size.height;
        if (!inside || [...taken, ...dots].some((other) => overlaps(box, other))) continue;
        taken.push(box);
        return { x: box.x, y: box.y, leader: away > 0 };
      }
    }
    return null;
  });
}
