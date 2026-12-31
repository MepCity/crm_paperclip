import { isSystemFieldId } from "../records/currencies";
import type { LayoutDefinition } from "./types";

function shortestColumn(columns: readonly (readonly string[])[]): number {
  let best = 0;
  columns.forEach((column, i) => {
    if (column.length < (columns[best]?.length ?? 0)) best = i;
  });
  return best;
}

/** The section holding the record's picture; the record page draws it without its fields. */
const IMAGE_SECTION = / Image$/;

/** Sections that can take a field, in layout order. */
export function fieldSections(layout: LayoutDefinition) {
  return layout.sections.filter(
    (section) =>
      !IMAGE_SECTION.test(section.label) && !section.fields.includes("field:Record_Image"),
  );
}

/** The section a field is drawn in; empty when it is unused. */
export function sectionOf(layout: LayoutDefinition, id: string): string {
  return layout.sections.find((s) => s.columns.some((column) => column.includes(id)))?.id ?? "";
}

/** Drops a field from the layout, which makes it an unused field. */
export function withFieldRemoved(layout: LayoutDefinition, id: string): LayoutDefinition {
  return {
    ...layout,
    sections: layout.sections.map((section) => ({
      ...section,
      fields: section.fields.filter((v) => v !== id),
      columns: section.columns.map((column) => column.filter((v) => v !== id)),
    })),
  };
}

/** Places a field at the end of a section's shortest column, and nowhere else. */
export function withFieldPlaced(
  layout: LayoutDefinition,
  id: string,
  sectionId = fieldSections(layout)[0]?.id,
): LayoutDefinition {
  const rest = withFieldRemoved(layout, id);
  return {
    ...rest,
    sections: rest.sections.map((section) => {
      if (section.id !== sectionId) return section;
      const target = shortestColumn(section.columns);
      return {
        ...section,
        fields: [...section.fields, id],
        columns: section.columns.map((column, c) => (c === target ? [...column, id] : column)),
      };
    }),
  };
}

/**
 * Whether the fields of the module stand elsewhere than in its own layout. Fields that were added
 * under them, or taken out from among them, arrange nothing; nor do those that the system places.
 */
export function isArranged(own: LayoutDefinition | undefined, saved: LayoutDefinition): boolean {
  const known = new Set(own?.sections.flatMap(({ columns }) => columns.flat()));
  return saved.sections.some(({ id, columns }) => {
    const before = own?.sections.find((section) => section.id === id)?.columns;
    if (before && before.length !== columns.length) return true;
    return columns.some((placed, index) => {
      const column = placed.filter((field) => !isSystemFieldId(field));
      const standing = (before?.[index] ?? []).filter((field) => column.includes(field));
      const kept = column.filter((field) => known.has(field));
      return (
        kept.length !== standing.length || standing.some((field, place) => field !== column[place])
      );
    });
  });
}
