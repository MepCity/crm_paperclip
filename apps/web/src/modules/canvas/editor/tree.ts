import { build, type Draft } from "@crm/core/canvas/build";
import {
  accepts,
  CANVAS_LIMITS,
  type CanvasPart,
  type CanvasPlace,
  type ContainerPart,
  childrenOf,
  type EditorDefinition,
  type EditorPart,
  isContainer,
  isSealedRule,
  treeProblem,
  walkParts,
} from "@crm/core/canvas/model";

export type Kind = Pick<CanvasPlace, "kind" | "listStyle">;
/** A gap between parts: before the child at `index` of `parent`; `null` is the sheet itself. */
export interface Slot {
  parent: string | null;
  index: number;
}
type Nodes = EditorDefinition["nodes"];

export function newId(nodes: Nodes): string {
  for (;;) {
    const id = `p${Math.random().toString(36).slice(2, 10)}`;
    if (id.length > 4 && !Object.hasOwn(nodes, id)) return id;
  }
}

export const parentOf = (definition: EditorDefinition, id: string): string | null =>
  Object.values(definition.nodes).find((part) => childrenOf(part).includes(id))?.id ?? null;

export const siblings = (definition: EditorDefinition, parent: string | null): readonly string[] =>
  parent === null ? definition.root : childrenOf(definition.nodes[parent]);

export function slotOf(definition: EditorDefinition, id: string): Slot {
  const parent = parentOf(definition, id);
  return { parent, index: siblings(definition, parent).indexOf(id) };
}

const withChildren = (
  definition: EditorDefinition,
  parent: string | null,
  children: readonly string[],
): EditorDefinition => {
  if (parent === null) return { ...definition, root: [...children] };
  const part = definition.nodes[parent];
  if (!isContainer(part)) return definition;
  return {
    ...definition,
    nodes: { ...definition.nodes, [parent]: { ...part, children: [...children] } as ContainerPart },
  };
};

/** The part and everything in it. */
export function inside(nodes: Nodes, id: string): string[] {
  return [id, ...childrenOf(nodes[id]).flatMap((child) => inside(nodes, child))];
}

export interface Clip {
  root: readonly string[];
  nodes: Readonly<Record<string, CanvasPart>>;
}

/** A part to take along. Sealed parts stay: only the stored design knows what they are. */
export function clip(nodes: Nodes, id: string): Clip | null {
  const found: Record<string, CanvasPart> = {};
  const take = (part: EditorPart | undefined): string[] => {
    if (!part || part.type === "sealed") return [];
    const children = childrenOf(part).flatMap((child) => take(nodes[child]));
    found[part.id] = isContainer(part) ? ({ ...part, children } as ContainerPart) : part;
    return [part.id];
  };
  const root = take(nodes[id]);
  return root.length ? { root, nodes: found } : null;
}

export const clipOf = (drafts: readonly Draft[]): Clip => build({ gap: 0, maxWidth: null }, drafts);

export const typeOf = (source: Clip): CanvasPart["type"] | undefined =>
  source.nodes[source.root[0] ?? ""]?.type;

/** On a table list everything lies in columns, so a part dropped between them brings its own. */
function fitted(kind: Kind, parent: string | null, source: Clip): Clip {
  if (kind.listStyle !== "table" || parent !== null || typeOf(source) === "column") return source;
  return {
    root: ["pcolumn"],
    nodes: {
      ...source.nodes,
      pcolumn: { id: "pcolumn", type: "column", children: [...source.root] },
    },
  };
}

/** Adds copies of the parts; null when they cannot lie there. */
export function insert(
  definition: EditorDefinition,
  kind: Kind,
  slot: Slot,
  source: Clip,
): { definition: EditorDefinition; id: string } | null {
  const parts = fitted(kind, slot.parent, source);
  if (Object.keys(definition.nodes).length + Object.keys(parts.nodes).length > CANVAS_LIMITS.parts)
    return null;
  const ids = new Map<string, string>();
  const nodes: Record<string, EditorPart> = { ...definition.nodes };
  for (const id of Object.keys(parts.nodes)) {
    const fresh = newId(nodes);
    ids.set(id, fresh);
    nodes[fresh] = { id: fresh, type: "sealed" };
  }
  const renamed = (id: string) => ids.get(id) ?? id;
  for (const part of Object.values(parts.nodes)) {
    const id = renamed(part.id);
    nodes[id] = isContainer(part)
      ? ({ ...part, id, children: part.children.map(renamed) } as ContainerPart)
      : { ...part, id };
  }
  const list = siblings(definition, slot.parent);
  const next = withChildren({ ...definition, nodes }, slot.parent, [
    ...list.slice(0, slot.index),
    ...parts.root.map(renamed),
    ...list.slice(slot.index),
  ]);
  const id = renamed(parts.root[0] ?? "");
  return treeProblem(next, kind) ? null : { definition: next, id };
}

/** Moves a part with all it holds; null when it cannot lie there or nothing would change. */
export function move(
  definition: EditorDefinition,
  kind: Kind,
  id: string,
  slot: Slot,
): EditorDefinition | null {
  if (slot.parent !== null && inside(definition.nodes, id).includes(slot.parent)) return null;
  const from = slotOf(definition, id);
  if (from.index < 0) return null;
  const same = from.parent === slot.parent;
  const index = same && slot.index > from.index ? slot.index - 1 : slot.index;
  if (same && index === from.index) return null;
  const without = withChildren(
    definition,
    from.parent,
    siblings(definition, from.parent).filter((child) => child !== id),
  );
  const list = siblings(without, slot.parent);
  const next = withChildren(without, slot.parent, [
    ...list.slice(0, index),
    id,
    ...list.slice(index),
  ]);
  return treeProblem(next, kind) ? null : next;
}

/** Without the part, what it holds, and the rules' mentions of them. */
export function remove(definition: EditorDefinition, id: string): EditorDefinition {
  const gone = new Set(inside(definition.nodes, id));
  const { parent } = slotOf(definition, id);
  const without = withChildren(
    definition,
    parent,
    siblings(definition, parent).filter((child) => child !== id),
  );
  return {
    ...without,
    nodes: Object.fromEntries(Object.entries(without.nodes).filter(([key]) => !gone.has(key))),
    rules: without.rules.map((rule) =>
      isSealedRule(rule) || !rule.targets.some((target) => gone.has(target))
        ? rule
        : { ...rule, targets: rule.targets.filter((target) => !gone.has(target)) },
    ),
  };
}

/** Where a part added without the pointer goes: into the chosen container, else behind the chosen part. */
export function slotFor(
  definition: EditorDefinition,
  kind: Kind,
  type: EditorPart["type"],
  selected: string | null,
): Slot {
  let at = selected;
  const chosen = at ? definition.nodes[at] : undefined;
  if (chosen && isContainer(chosen) && accepts(kind, chosen.type, type))
    return { parent: chosen.id, index: chosen.children.length };
  while (at) {
    const { parent, index } = slotOf(definition, at);
    const holder = parent ? (definition.nodes[parent]?.type ?? null) : null;
    if (
      index >= 0 &&
      (accepts(kind, holder, type) || (parent === null && kind.listStyle === "table"))
    )
      return { parent, index: index + 1 };
    at = parent;
  }
  return { parent: null, index: definition.root.length };
}

/** Every part in the order it is read, with its depth. */
export function outline(definition: EditorDefinition): { part: EditorPart; depth: number }[] {
  const lines: { part: EditorPart; depth: number }[] = [];
  walkParts(definition, (part, _parent, depth) => lines.push({ part, depth }));
  return lines;
}
