/**
 * How a module list shows its records. The address and the saved choice carry these values;
 * `table` and `board` are the List and the Kanban tile.
 */
export const LIST_PRESENTATIONS = [
  "table",
  "board",
  "sheet",
  "chart",
  "timeline",
  "split",
] as const;
export type ListPresentation = (typeof LIST_PRESENTATIONS)[number];

export const isListPresentation = (value: unknown): value is ListPresentation =>
  (LIST_PRESENTATIONS as readonly unknown[]).includes(value);

/** The address wins, then the person's last choice in this module, then the module's own start. */
export function chosenPresentation(input: {
  requested: string | null;
  saved: string;
  fallback: ListPresentation;
  offered: readonly ListPresentation[];
}): ListPresentation {
  const usable = (value: unknown): value is ListPresentation =>
    isListPresentation(value) && input.offered.includes(value);
  if (usable(input.requested)) return input.requested;
  if (usable(input.saved)) return input.saved;
  return input.fallback;
}

/** Presentations that are built; the tiles of the others stay disabled. */
export const BUILT_PRESENTATIONS: readonly ListPresentation[] = [
  "table",
  "board",
  "sheet",
  "chart",
  "timeline",
];
