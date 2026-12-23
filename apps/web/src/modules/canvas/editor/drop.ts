import {
  accepts,
  type EditorDefinition,
  type EditorPart,
  isContainer,
} from "@crm/core/canvas/model";
import { inside, type Kind, type Slot, siblings, slotOf } from "./tree";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Drop {
  slot: Slot;
  /** Where the mark is drawn: a thin line between parts or the frame of an empty container. */
  mark: Box;
  frame: boolean;
}
export interface Dragged {
  type: EditorPart["type"];
  /** The part that is moved; a new one has none. */
  id?: string;
}

const EDGE = 7;

/** Whether the children of a part stand next to each other. */
export function runsAcross(definition: EditorDefinition, kind: Kind, id: string | null): boolean {
  if (id === null) return kind.listStyle === "table";
  const part = definition.nodes[id];
  return (
    part?.type === "grid" ||
    part?.type === "table" ||
    (part?.type === "box" && part.direction === "row")
  );
}

/**
 * The gap a dragged part would go to. `boxOf` measures a part (`null` the sheet); `hit` is the
 * innermost part under the pointer.
 */
export function findDrop(
  definition: EditorDefinition,
  kind: Kind,
  dragged: Dragged,
  pointer: { x: number; y: number },
  hit: string | null,
  boxOf: (id: string | null) => Box | null,
): Drop | null {
  const taken = new Set(dragged.id ? inside(definition.nodes, dragged.id) : []);
  const fits = (parent: string | null) =>
    !(parent !== null && taken.has(parent)) &&
    (accepts(
      kind,
      parent === null ? null : (definition.nodes[parent]?.type ?? null),
      dragged.type,
    ) ||
      (parent === null && kind.listStyle === "table" && dragged.type !== "tab"));

  let target = hit;
  while (target !== null) {
    const part = definition.nodes[target];
    const box = boxOf(target);
    if (
      part &&
      box &&
      isContainer(part) &&
      fits(target) &&
      !atEdge(pointer, box, part.children.length)
    )
      return gapIn(definition, kind, target, pointer, box, taken, boxOf);
    target = slotOf(definition, target).parent;
  }
  const sheet = boxOf(null);
  return sheet && fits(null) ? gapIn(definition, kind, null, pointer, sheet, taken, boxOf) : null;
}

/** Close to the rim somebody means the place next to the container; an empty one is easier to hit. */
function atEdge({ x, y }: { x: number; y: number }, box: Box, children: number): boolean {
  const rim = children ? EDGE : 2;
  return y - box.top < rim || box.bottom - y < rim || x - box.left < rim || box.right - x < rim;
}

function gapIn(
  definition: EditorDefinition,
  kind: Kind,
  parent: string | null,
  { x, y }: { x: number; y: number },
  box: Box,
  taken: ReadonlySet<string>,
  boxOf: (id: string | null) => Box | null,
): Drop {
  const across = runsAcross(definition, kind, parent);
  const list = siblings(definition, parent);
  let best: { index: number; box: Box; distance: number } | null = null;
  for (const [index, id] of list.entries()) {
    const child = taken.has(id) && id !== [...taken][0] ? null : boxOf(id);
    if (!child || child.right - child.left + child.bottom - child.top === 0) continue;
    const dx = Math.max(child.left - x, 0, x - child.right);
    const dy = Math.max(child.top - y, 0, y - child.bottom);
    const distance = Math.hypot(dx, dy);
    if (!best || distance < best.distance) best = { index, box: child, distance };
  }
  if (!best) return { slot: { parent, index: list.length }, mark: box, frame: true };
  const near = best.box;
  const after = across ? x > (near.left + near.right) / 2 : y > (near.top + near.bottom) / 2;
  const at = across ? (after ? near.right : near.left) : after ? near.bottom : near.top;
  return {
    slot: { parent, index: best.index + (after ? 1 : 0) },
    mark: across
      ? { left: at - 1.5, right: at + 1.5, top: near.top, bottom: near.bottom }
      : { left: near.left, right: near.right, top: at - 1.5, bottom: at + 1.5 },
    frame: false,
  };
}
