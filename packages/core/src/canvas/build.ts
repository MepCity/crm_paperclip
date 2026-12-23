import type { CanvasDefinition, CanvasPage, CanvasPart, CanvasRule } from "./model";

/** A part with its children written inside it, for designs made in code. */
export type Draft = {
  [T in CanvasPart["type"]]: Omit<Extract<CanvasPart, { type: T }>, "id" | "children"> &
    (Extract<CanvasPart, { type: T }> extends { children: unknown }
      ? { children: readonly (Draft | null)[] }
      : object);
}[CanvasPart["type"]];

/** Gives every part an id; `null` drafts are left out. */
export function build(
  page: CanvasPage,
  parts: readonly (Draft | null)[],
  rules: readonly CanvasRule[] = [],
): CanvasDefinition {
  const nodes: Record<string, CanvasPart> = {};
  let count = 0;
  const add = (drafts: readonly (Draft | null)[]): string[] =>
    drafts.flatMap((draft) => {
      if (!draft) return [];
      count += 1;
      const id = `p${count}`;
      nodes[id] = {
        ...draft,
        id,
        ...("children" in draft ? { children: add(draft.children) } : {}),
      } as CanvasPart;
      return [id];
    });
  const root = add(parts);
  return { version: 1, page, root, nodes, rules };
}

export const row = (
  children: readonly (Draft | null)[],
  more: Partial<Extract<Draft, { type: "box" }>> = {},
): Draft => ({
  type: "box",
  direction: "row",
  gap: 12,
  align: "center",
  justify: "start",
  wrap: true,
  ...more,
  children,
});
export const stack = (
  children: readonly (Draft | null)[],
  more: Partial<Extract<Draft, { type: "box" }>> = {},
): Draft => ({
  type: "box",
  direction: "column",
  gap: 4,
  align: "stretch",
  justify: "start",
  wrap: false,
  ...more,
  children,
});
export const field = (
  name: string,
  more: Partial<Extract<Draft, { type: "field" }>> = {},
): Draft => ({
  type: "field",
  field: name,
  label: "none",
  ...more,
});
