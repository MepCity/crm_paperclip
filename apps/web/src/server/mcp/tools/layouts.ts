import {
  type CustomizationField,
  type LayoutDefinition,
  schemaRevision,
} from "@crm/core/customization";
import {
  fieldSections,
  withFieldPlaced,
  withFieldRemoved,
} from "@crm/core/customization/layout-placement";
import { NotFoundError, ValidationError } from "@crm/core/errors";
import { sameValue } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import { z } from "zod";
import {
  addSection,
  moveFieldToColumn,
  removeSection,
  renameSection,
  reorderSection,
  setSectionColumnCount,
} from "@/modules/settings-modules/layouts-api";
import { defineTool } from "../tool";
import {
  fieldInput,
  findField,
  findSection,
  type ModuleSetup,
  moduleName,
  openSetup,
  readSetup,
  shownSections,
} from "./module-setup";
import { readModule, visibleModules } from "./modules";

const layoutInput = z
  .string()
  .max(200)
  .optional()
  .describe("Id of the layout from getLayouts. A module has one, so it can be left out.");

function checkLayout({ layout, shown }: ModuleSetup, asked?: string): LayoutDefinition {
  if (!layout || (asked && asked !== layout.id))
    throw new NotFoundError(
      `${shown.apiName} has no ${asked ? "such layout. getLayouts gives the id" : "layout"}.`,
    );
  return layout;
}

function fullLayout(setup: ModuleSetup, layout: LayoutDefinition) {
  const sections = shownSections(setup);
  const placed = new Set(layout.sections.flatMap(({ columns }) => columns.flat()));
  return {
    module: setup.shown.apiName,
    id: layout.id,
    label: layout.label,
    sections,
    unused_fields: setup.shown.fields.flatMap(({ id, apiName }) =>
      placed.has(id) ? [] : [apiName],
    ),
  };
}

export const getLayouts = defineTool({
  name: "getLayouts",
  title: "List layouts",
  description:
    "The layout of one module, that is the arrangement of its form and record page: id, name and sections with the number of fields. getLayoutById gives the fields of each section.",
  access: "read",
  input: z.strictObject({ module: moduleName }),
  module: ({ module }) => module,
  async run(tools, { module }) {
    const setup = await readSetup(tools, module);
    const { layout, shown } = setup;
    return {
      module: shown.apiName,
      layouts: layout
        ? [
            {
              id: layout.id,
              label: layout.label,
              default: layout.isDefault,
              sections: shownSections(setup).map(({ id, label, columns }) => ({
                id,
                label,
                fields: columns.flat().length,
              })),
            },
          ]
        : [],
    };
  },
});

export const getLayoutById = defineTool({
  name: "getLayoutById",
  title: "Get a layout",
  description:
    "One layout with its sections and, per column from top to bottom, the API names of the fields. unused_fields are on no form; they keep their values.",
  access: "read",
  input: z.strictObject({ module: moduleName, layout: layoutInput }),
  module: ({ module }) => module,
  async run(tools, input) {
    const setup = await readSetup(tools, input.module);
    return fullLayout(setup, checkLayout(setup, input.layout));
  },
});

const sectionInput = z.string().min(1).max(200).describe("Name or id of the section.");
const sectionLabel = z.string().trim().min(1).max(100);
const columnsInput = z.literal([1, 2]);
const changeInput = z.discriminatedUnion("do", [
  z.strictObject({
    do: z.literal("move_field").describe("Moves a field, or puts an unused one on the form."),
    field: fieldInput,
    section: sectionInput.optional(),
    column: columnsInput.optional().describe("Without it: the shorter one."),
    before: fieldInput
      .optional()
      .describe("Puts it in front of this field, in the same column; then leave the others out."),
  }),
  z.strictObject({
    do: z.literal("hide_field").describe("Takes a field off the form. Its values stay."),
    field: fieldInput,
  }),
  z.strictObject({
    do: z.literal("add_section"),
    label: sectionLabel,
    columns: columnsInput.default(2),
  }),
  z.strictObject({ do: z.literal("rename_section"), section: sectionInput, label: sectionLabel }),
  z.strictObject({
    do: z.literal("move_section"),
    section: sectionInput,
    before: sectionInput.optional().describe("Without it: to the end."),
  }),
  z.strictObject({ do: z.literal("set_columns"), section: sectionInput, columns: columnsInput }),
  z.strictObject({
    do: z.literal("remove_section").describe("Its fields become unused; none is deleted."),
    section: sectionInput,
  }),
]);
type Change = z.output<typeof changeInput>;

function placedBefore(
  layout: LayoutDefinition,
  field: CustomizationField,
  before: CustomizationField,
): LayoutDefinition {
  const rest = withFieldRemoved(layout, field.id);
  const insert = (list: readonly string[]) =>
    list.flatMap((id) => (id === before.id ? [field.id, id] : [id]));
  if (
    field.id === before.id ||
    !rest.sections.some((one) => one.columns.flat().includes(before.id))
  )
    throw new ValidationError({
      changes: [`"${before.apiName}" is not on the form, so nothing can stand in front of it.`],
    });
  return {
    ...rest,
    sections: rest.sections.map((section) => ({
      ...section,
      fields: insert(section.fields),
      columns: section.columns.map(insert),
    })),
  };
}

function moveField(
  setup: ModuleSetup,
  layout: LayoutDefinition,
  { field: name, section: into, column, before }: Extract<Change, { do: "move_field" }>,
): LayoutDefinition {
  const field = findField(setup, name);
  if (before) {
    if (into || column)
      throw new ValidationError({ changes: ["Give either before, or section and column."] });
    return placedBefore(layout, field, findField(setup, before));
  }
  if (!into)
    throw new ValidationError({ changes: [`Say where "${name}" goes: section or before.`] });
  const section = findSection(setup, layout, into);
  if (!fieldSections(layout).some(({ id }) => id === section.id))
    throw new ValidationError({ changes: [`The section "${section.label}" takes no fields.`] });
  const placed = withFieldPlaced(layout, field.id, section.id);
  if (!column) return placed;
  if (column > section.columnCount)
    throw new ValidationError({ changes: [`"${section.label}" has one column only.`] });
  return moveFieldToColumn(placed, section.id, 2 - column, column - 1, field.id);
}

/** Whether a section holds a field this person does not see and would take off the form unknowingly. */
function hiddenIn({ shown }: ModuleSetup, { sections }: LayoutDefinition, id: string): boolean {
  const seen = new Set(shown.fields.map((field) => field.id));
  return sections.some(
    (one) => one.id === id && one.columns.flat().some((field) => !seen.has(field)),
  );
}

function applied(
  setup: ModuleSetup,
  layout: LayoutDefinition,
  change: Change,
  index: number,
): LayoutDefinition {
  if (change.do === "move_field") return moveField(setup, layout, change);
  if (change.do === "hide_field")
    return withFieldRemoved(layout, findField(setup, change.field).id);
  if (change.do === "add_section") {
    const next = addSection(layout, change.label, change.columns);
    const last = next.sections.length - 1;
    // Two sections of one call are made in the same millisecond, which their id is made of.
    return {
      ...next,
      sections: next.sections.map((one, at) =>
        at === last ? { ...one, id: `${one.id}-${index}` } : one,
      ),
    };
  }
  const { id } = findSection(setup, layout, change.section);
  const at = (wanted: string) => layout.sections.findIndex((section) => section.id === wanted);
  switch (change.do) {
    case "rename_section":
      return renameSection(layout, id, change.label);
    case "set_columns":
      return setSectionColumnCount(layout, id, change.columns);
    case "remove_section":
      if (layout.sections.length < 2)
        throw new ValidationError({ changes: ["The last section cannot be removed."] });
      if (hiddenIn(setup, layout, id))
        throw new ValidationError({
          changes: [
            `The section "${change.section}" also holds fields that this person may not see, so it cannot be removed here.`,
          ],
        });
      return removeSection(layout, id);
    case "move_section": {
      const from = at(id);
      if (!change.before) return reorderSection(layout, from, layout.sections.length - 1);
      const to = at(findSection(setup, layout, change.before).id);
      return reorderSection(layout, from, from < to ? to - 1 : to);
    }
  }
}

export const updateLayout = defineTool({
  name: "updateLayout",
  title: "Change a layout",
  description:
    'Rearranges the form and the record page of a module: moves, shows and hides fields, and adds, renames, moves and removes sections. The changes are made in their order and saved together, or not at all. Everybody of the organization sees the result. Example: {"module":"Leads","changes":[{"do":"add_section","label":"Budget"},{"do":"move_field","field":"Budget_Range","section":"Budget"}]}',
  access: "execute",
  effect: { destructive: true, idempotent: false },
  input: z.strictObject({
    module: moduleName,
    layout: layoutInput,
    changes: z.array(changeInput).min(1).max(50),
  }),
  module: ({ module }) => module,
  async run(tools, input) {
    const setup = await openSetup(tools, input.module);
    const before = checkLayout(setup, input.layout);
    const layout = input.changes.reduce(
      (current, change, index) => applied(setup, current, change, index),
      before,
    );
    const changed = !sameValue(layout, before);
    if (changed) await setup.execute({ type: "layout.patch", layout });
    const after = await readSetup(tools, setup.effective.apiName);
    return { changed, ...fullLayout(after, checkLayout(after)) };
  },
});

export const getModuleByApiName = defineTool({
  name: "getModuleByApiName",
  title: "Get a module",
  description:
    "One module in short: names, number of fields, fields that were added, layout, number of rules on the form, and the lookups that lead to it.",
  access: "read",
  input: z.strictObject({ module: moduleName }),
  module: ({ module }) => module,
  async run(tools, input) {
    const { apiName } = await readModule(tools, input.module);
    const [{ shown, layout, effective }, modules] = await Promise.all([
      readSetup(tools, apiName),
      visibleModules(tools),
    ]);
    return {
      module: apiName,
      revision: schemaRevision(effective),
      singular: shown.singularLabel,
      plural: shown.pluralLabel,
      custom: isMadeModule(apiName),
      fields: shown.fields.length,
      added_fields: shown.fields.flatMap((field) => (field.custom ? [field.apiName] : [])),
      ...(layout ? { layout: { id: layout.id, label: layout.label } } : {}),
      business_card_fields: shown.businessCardFields,
      validation_rules: shown.validationRules?.length ?? 0,
      layout_rules: shown.layoutRules?.length ?? 0,
      looked_up_by: modules.flatMap((other) =>
        other.fields.flatMap(({ apiName: field, lookup }) =>
          (lookup?.modules ?? (lookup ? [lookup.module] : [])).includes(apiName)
            ? [`${other.apiName}.${field}`]
            : [],
        ),
      ),
    };
  },
});
