import type {
  KioskAction,
  KioskDefinition,
  KioskElement,
  KioskElementOf,
  KioskInput,
  KioskItem,
} from "./model";

/** Short ways to write kiosks in tests. */
export const input = (id: string, rest: Partial<KioskInput> = {}): KioskInput => ({
  kind: "input",
  id,
  label: `Label ${id}`,
  type: "text",
  required: false,
  readOnly: false,
  tooltip: "",
  options: [],
  value: null,
  ...rest,
});

export const screen = (
  id: string,
  next: string | null,
  items: KioskItem[] = [],
  buttons: KioskElementOf<"screen">["buttons"] = [
    { id: "go", label: "Next", style: "primary", next },
  ],
): KioskElement => ({ kind: "screen", id, name: `Screen ${id}`, x: 0, y: 0, items, buttons });

export const act = (
  id: string,
  action: KioskAction,
  next: string | null = null,
  failure: { next: string | null } | null = null,
): KioskElement => ({
  kind: "action",
  id,
  name: `Action ${id}`,
  x: 0,
  y: 0,
  action,
  next,
  failure,
});

export const loop = (
  id: string,
  times: KioskElementOf<"loop">["times"],
  body: string | null,
  next: string | null = null,
): KioskElement => ({ kind: "loop", id, name: `Loop ${id}`, x: 0, y: 0, times, body, next });

export const decision = (
  id: string,
  rows: { field: string; comparator: string; value: unknown; next: string | null }[],
  otherwise: string | null = null,
): KioskElement => ({
  kind: "decision",
  id,
  name: `Decision ${id}`,
  x: 0,
  y: 0,
  branches: rows.map(({ next, ...row }, index) => ({
    id: `b${index}`,
    label: `Branch ${index}`,
    criteria: { pattern: "1", rows: [row] } as never,
    next,
  })),
  otherwise,
});

export const kiosk = (...elements: KioskElement[]): KioskDefinition => ({
  start: elements[0]?.id ?? null,
  elements,
});

export const fixed = (value: string | number | boolean | string[] | null) =>
  ({ kind: "fixed", value }) as const;
export const ref = (name: string) => ({ kind: "ref", ref: name }) as const;
