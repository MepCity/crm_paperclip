import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD, SYSTEM_FIELD_PREFIX } from "../records/currencies";
import { PIPELINE_FIELD_ID, STAGE_FIELD_ID } from "../records/pipelines";
import type { CustomizationField, LayoutDefinition } from "./types";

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

const CURRENCY_FIELD_IDS = [CURRENCY_FIELD, EXCHANGE_RATE_FIELD].map(
  (name) => `${SYSTEM_FIELD_PREFIX}${name}`,
);

/** Both fields follow the first amount of the layout. */
export function withCurrencyFields(
  layout: LayoutDefinition,
  amounts: ReadonlySet<string>,
): LayoutDefinition {
  let done = false;
  const after = (list: readonly string[]) => {
    const index = list.findIndex((id) => amounts.has(id));
    return index < 0
      ? undefined
      : [...list.slice(0, index + 1), ...CURRENCY_FIELD_IDS, ...list.slice(index + 1)];
  };
  return {
    ...layout,
    sections: layout.sections.map((section) => {
      const column = done
        ? -1
        : section.columns.findIndex((entries) => after(entries) !== undefined);
      if (column < 0) return section;
      done = true;
      return {
        ...section,
        fields: after(section.fields) ?? [...section.fields, ...CURRENCY_FIELD_IDS],
        columns: section.columns.map((entries, index) =>
          index === column ? (after(entries) ?? entries) : entries,
        ),
      };
    }),
  };
}

/** The pipeline stands before the stage it decides. */
export function withPipelineField(layout: LayoutDefinition): LayoutDefinition {
  const before = (list: readonly string[]) =>
    list.flatMap((id) => (id === STAGE_FIELD_ID ? [PIPELINE_FIELD_ID, id] : [id]));
  return {
    ...layout,
    sections: layout.sections.map((section) => ({
      ...section,
      fields: before(section.fields),
      columns: section.columns.map(before),
    })),
  };
}

const amountsOf = (fields: readonly Pick<CustomizationField, "id" | "dataType">[]) =>
  new Set(fields.filter(({ dataType }) => dataType === "currency").map(({ id }) => id));

/** The layout without the currency fields that stand where the system puts them. */
function withoutGivenCurrency(
  layout: LayoutDefinition,
  amounts: ReadonlySet<string>,
): LayoutDefinition {
  const bare = CURRENCY_FIELD_IDS.reduce(withFieldRemoved, layout);
  const given = withCurrencyFields(bare, amounts);
  const same = layout.sections.every(({ columns }, index) =>
    columns.every((ids, at) => ids.join() === given.sections[index]?.columns[at]?.join()),
  );
  return same ? bare : layout;
}

/**
 * Whether the fields of the module stand elsewhere than in its own layout. Fields that were added
 * under them, or taken out from among them, arrange nothing; nor do those that still stand where
 * the system put them. That place is next to an amount, which may be one of the `fields` added.
 */
export function isArranged(
  own: LayoutDefinition | undefined,
  saved: LayoutDefinition,
  fields: readonly Pick<CustomizationField, "id" | "dataType">[],
): boolean {
  const amounts = amountsOf(fields);
  const given = own && withPipelineField(withCurrencyFields(own, amounts));
  const known = new Set(given?.sections.flatMap(({ columns }) => columns.flat()));
  return withoutGivenCurrency(saved, amounts).sections.some(({ id, columns }) => {
    const before = given?.sections.find((section) => section.id === id)?.columns;
    if (before && before.length !== columns.length) return true;
    return columns.some((column, index) => {
      const standing = (before?.[index] ?? []).filter((field) => column.includes(field));
      const kept = column.filter((field) => known.has(field));
      return (
        kept.length !== standing.length || standing.some((field, place) => field !== column[place])
      );
    });
  });
}
