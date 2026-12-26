import type { LayoutDrag } from "./layout-drag";
import type { FieldPosition } from "./layouts-api";

export type LayoutPoint = { x: number; y: number };
export type LayoutDestination =
  | { type: "column"; position?: FieldPosition }
  | { type: "section"; index: number }
  | { type: "palette" };
export type LayoutLanding = { key: string; destination: LayoutDestination };

const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
const distance = (value: number, start: number, end: number) =>
  Math.max(start - value, value - end, 0);

/** Resolve from the pointer and the current boxes, including when the canvas has scrolled. */
export function layoutDropAt(
  canvas: HTMLElement,
  item: LayoutDrag,
  { x, y }: LayoutPoint,
): LayoutLanding {
  if (item.type === "section" || item.type === "newSection") {
    const sections = [...canvas.querySelectorAll<HTMLElement>("[data-section]")];
    const gaps = [...canvas.querySelectorAll<HTMLElement>("[data-section-drop]")];
    const next = sections.findIndex((section) => y < middle(section.getBoundingClientRect()));
    const index = Number(gaps[next === -1 ? gaps.length - 1 : next]?.dataset.sectionDrop ?? 0);
    return { key: `section:${index}`, destination: { type: "section", index } };
  }

  let column: HTMLElement | undefined;
  let nearestY = Number.POSITIVE_INFINITY;
  let nearestX = Number.POSITIVE_INFINITY;
  for (const candidate of canvas.querySelectorAll<HTMLElement>("[data-field-drop] [data-column]")) {
    const { top, bottom, left, right } = candidate.getBoundingClientRect();
    const dy = distance(y, top, bottom);
    const dx = distance(x, left, right);
    if (dy < nearestY || (dy === nearestY && dx < nearestX)) {
      column = candidate;
      nearestY = dy;
      nearestX = dx;
    }
  }
  const section = column?.closest<HTMLElement>("[data-section]")?.dataset.section;
  if (!column || !section) return { key: "empty-canvas", destination: { type: "column" } };

  const before = [...column.querySelectorAll<HTMLElement>("[data-field-id]")].find(
    (field) => y < middle(field.getBoundingClientRect()),
  )?.dataset.fieldId;
  const index = Number(column.dataset.column);
  return {
    key: before ? `field:${before}` : `column:${section}:${index}`,
    destination: { type: "column", position: { section, column: index, before } },
  };
}
