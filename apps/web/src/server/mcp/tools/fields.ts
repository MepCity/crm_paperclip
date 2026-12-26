import { randomUUID } from "node:crypto";
import type { CustomizationField } from "@crm/core/customization";
import { ADDABLE_FIELD_TYPES, PICKLIST_COLORS } from "@crm/core/customization/field-types";
import { STATE_SET, setOptions } from "@crm/core/customization/global-sets";
import {
  fieldSections,
  sectionOf,
  withFieldPlaced,
} from "@crm/core/customization/layout-placement";
import { NotFoundError, ValidationError } from "@crm/core/errors";
import {
  FORMULA_RETURN_TYPES,
  MAX_FIXED_ROWS,
  MAX_SUBFORM_COLUMNS,
  MAX_SUBFORM_ROWS,
  ROLLUP_FUNCTIONS,
  rollupSource,
  rollupType,
  SUBFORM_COLUMN_TYPES,
  SUBFORM_TITLE_TYPES,
} from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { sameText } from "@crm/core/text";
import { z } from "zod";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { decodeCriteria } from "@/lib/api/wire/codec";
import { getGlobalSetService } from "@/lib/customization";
import {
  changesOf,
  draftError,
  draftOf,
  type FieldDraft,
  type FieldKind,
  fieldOf,
  formulaError,
  kindOf,
  newColumn,
  newDraft,
  newOption,
  settingsOf,
  withGlobalSet,
  withKind,
} from "@/modules/settings-modules/field-draft";
import { addSection } from "@/modules/settings-modules/layouts-api";
import { defineTool, type ToolContext } from "../tool";
import { builderWords } from "../tool-words";
import { brief } from "./brief";
import {
  fieldInput,
  findField,
  findSection,
  type ModuleSetup,
  moduleName,
  openSetup,
  readSetup,
} from "./module-setup";
import { describeField, readModule } from "./modules";

const KINDS = [
  ...ADDABLE_FIELD_TYPES,
  "percent",
  "radio",
  "formula",
  "rollup",
] as const satisfies readonly FieldKind[];

export const colorInput = z.enum(PICKLIST_COLORS).optional();
export const labelInput = z.string().trim().min(1).max(100);
const optionLabel = z.string().trim().min(1).max(120);
const storedValue = z.string().min(1).max(120).describe("Stored value of an option.");

/** What a field can be given when it is added and later. */
const settingsInput = {
  required: z.boolean().optional().describe("Asked for on the next save of each record."),
  read_only: z.boolean().optional(),
  unique: z.boolean().optional().describe("No two records may hold the same value."),
  quick_create: z.boolean().optional().describe("Also shown in the short create form."),
  max_length: z
    .number()
    .int()
    .min(1)
    .max(32_000)
    .optional()
    .describe("text up to 255, textarea up to 32000."),
  decimal_places: z.number().int().min(0).max(9).optional(),
  tooltip: z
    .string()
    .trim()
    .max(255)
    .optional()
    .describe('Help text beside the field; "" for none.'),
  default_value: z
    .union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string()).max(100), z.null()])
    .optional()
    .describe('Default: option label or stored value, YYYY-MM-DD, "creation", or null.'),
  related_list_title: labelInput
    .optional()
    .describe("multiselectlookup only: title of the list on the pages of the linked records."),
  auto_number: z
    .strictObject({
      prefix: z.string().max(50).default(""),
      start: z.number().int().min(0).max(999_999_999).default(1),
      suffix: z.string().max(50).default(""),
    })
    .optional()
    .describe("autonumber only."),
  number_existing_records: z
    .literal(true)
    .optional()
    .describe("autonumber only: numbers all existing records anew, in the order of creation."),
  max_files: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("imageupload and fileupload only."),
  formula: z
    .strictObject({
      expression: z
        .string()
        .min(1)
        .max(5000)
        .describe(`Fields stand as \${API_Name}, for example "\${Amount} * 0.2".`),
      returns: z.enum(FORMULA_RETURN_TYPES).optional().describe("Fixed once the field is there."),
      empty_as_zero: z
        .boolean()
        .default(false)
        .describe("Whether an empty field counts as 0; otherwise the result is empty."),
    })
    .optional()
    .describe("formula only."),
};
/** In updateField, which only says where the longer ones are explained. */
const againInput = {
  default_value: brief(settingsInput.default_value, z.unknown(), "As in createFields.").optional(),
  auto_number: brief(
    settingsInput.auto_number,
    z.looseObject({}),
    "As in createFields.",
  ).optional(),
  formula: brief(settingsInput.formula, z.looseObject({}), "As in createFields.").optional(),
};
type Settings = z.output<z.ZodObject<typeof settingsInput>>;

/** Which setting of the field dialog stands behind an argument. */
const DIALOG = {
  required: "required",
  read_only: "readOnly",
  unique: "unique",
  quick_create: "quickCreate",
  max_length: "maxLength",
  default_value: "defaultValue",
  related_list_title: "relatedLabel",
  auto_number: "autoNumber",
  number_existing_records: "autoNumber",
  max_files: "files",
  formula: "formula",
  subform: "subform",
  rollup: "rollup",
  options: "options",
  global_picklist: "globalSet",
  lookup_module: "target",
} as const satisfies Record<string, keyof ReturnType<typeof settingsOf>>;

/** Refuses what the dialog would not offer for the kind, instead of leaving it out in silence. */
function checkApplies(kind: FieldKind, input: object, field?: CustomizationField): void {
  const settings = settingsOf(kind, field);
  const given = Object.entries(input).flatMap(([name, value]) =>
    value === undefined ? [] : [name],
  );
  const wrong = given.filter((name) =>
    name === "decimal_places"
      ? !settings.decimals && !settings.formula && !settings.rollup
      : name in DIALOG && !settings[DIALOG[name as keyof typeof DIALOG]],
  );
  if (wrong.length)
    throw new ValidationError(
      Object.fromEntries(
        wrong.map((name) => [
          name,
          [
            name === "options" && field?.globalSet
              ? `The values come from the global picklist "${field.globalSet}". Change them with updateGlobalPicklistById.`
              : `This cannot be set for ${field ? `"${field.apiName}", a field` : "a field"} of the type ${kind}. Leave it out.`,
          ],
        ]),
      ),
    );
}

const orKeep = <T>(value: T | undefined, before: T): T => (value === undefined ? before : value);

function withSettings(draft: FieldDraft, input: Settings): FieldDraft {
  const { auto_number: number, formula } = input;
  return {
    ...draft,
    required: orKeep(input.required, draft.required),
    readOnly: orKeep(input.read_only, draft.readOnly),
    unique: orKeep(input.unique, draft.unique),
    quickCreate: orKeep(input.quick_create, draft.quickCreate),
    maxLength: orKeep(input.max_length?.toString(), draft.maxLength),
    decimals: orKeep(input.decimal_places?.toString(), draft.decimals),
    tooltip: orKeep(input.tooltip, draft.tooltip),
    relatedLabel: orKeep(input.related_list_title, draft.relatedLabel),
    maxFiles: orKeep(input.max_files?.toString(), draft.maxFiles),
    renumber: input.number_existing_records === true,
    ...(number
      ? { prefix: number.prefix, start: String(number.start), suffix: number.suffix }
      : {}),
    ...(formula
      ? {
          expression: formula.expression,
          returnType: formula.returns ?? draft.returnType,
          blank: formula.empty_as_zero ? ("zero" as const) : ("empty" as const),
        }
      : {}),
  };
}

/** The default value last, because it has to be one of the options the field offers by then. */
function withDefault(draft: FieldDraft, value: Settings["default_value"]): FieldDraft {
  if (value === undefined) return draft;
  if (value === "creation" && settingsOf(draft.kind, draft.field).onCreation)
    return { ...draft, onCreation: true, defaultValue: null };
  const offered = draft.globalSet
    ? draft.setOptions
    : draft.options.map(({ label, existing }) => ({
        displayValue: label,
        storedValue: existing?.storedValue ?? label.trim(),
      }));
  const stored = (name: string) => {
    const option =
      offered.find((one) => one.storedValue === name) ??
      offered.find((one) => sameText(one.displayValue, name));
    if (!option) throw new ValidationError({ default_value: [`"${name}" is not an option.`] });
    return option.storedValue;
  };
  const choice = ["picklist", "radio", "multiselectpicklist"].includes(draft.kind);
  const defaultValue =
    !choice || value === null
      ? value
      : draft.kind === "multiselectpicklist"
        ? [value].flat().map((one) => stored(String(one)))
        : stored(String(value));
  return { ...draft, onCreation: false, defaultValue };
}

function checkDraft(draft: FieldDraft, { effective }: ModuleSetup): void {
  const error = draftError(
    draft,
    effective.fields.filter(({ lifecycle }) => lifecycle === "active"),
    effective.apiName,
  );
  if (error)
    throw new ValidationError({}, translator("en")(error.key satisfies MessageKey, error.values));
}

/** The draft with its values from a global picklist, or from a list of its own again. */
async function withSet(
  { ctx }: ToolContext,
  module: string,
  draft: FieldDraft,
  id: string | null | undefined,
  replace: Record<string, string> = {},
): Promise<FieldDraft> {
  if (id === undefined || id === (draft.field?.globalSet ?? null)) return draft;
  if (id === null) return withGlobalSet(draft, undefined);
  const set = fixtureCustomizationPort().globalSets(ctx.orgId)?.get(id);
  if (!set || id === STATE_SET)
    throw new ValidationError({
      global_picklist: [`There is no global picklist "${id}". getBulkGlobalPicklists lists them.`],
    });
  const next = withGlobalSet(draft, { id, name: set.name, options: setOptions(set) });
  if (!draft.field) return next;
  const join = await getGlobalSetService(ctx).joinImpact(module, draft.field.id, id);
  const open = join.filter(({ value, uses }) => uses.length || !replace[value]);
  if (open.length)
    throw new ValidationError({
      replace_values: open.map(({ value, records, uses }) =>
        uses.length
          ? `"${value}" is used by ${uses.map(({ name, module: of }) => name || of).join(", ")}. It has to be changed there first.`
          : `${records} records hold "${value}", which the global picklist does not have. Name the stored value that takes its place.`,
      ),
    });
  return { ...next, join, replace };
}

/** A field with everything that can be set, for whoever is about to change it. */
export function fullField(setup: ModuleSetup, name: string) {
  const { id } = findField(setup, name);
  const field = setup.shown.fields.find((one) => one.id === id);
  if (!field) throw new NotFoundError();
  const section = setup.layout?.sections.find(
    (one) => one.id === sectionOf(setup.layout as NonNullable<typeof setup.layout>, id),
  );
  const { options: _, ...described } = describeField(field);
  const { decimalPlaces, tooltip, defaultValue, globalSet, autoNumber, formula, upload } = field;
  return {
    module: setup.shown.apiName,
    id,
    ...described,
    type: kindOf(field),
    custom: field.custom,
    section: section ? { id: section.id, label: section.label } : null,
    quick_create: field.views.quickCreate,
    ...(field.relatedLabel ? { related_list_title: field.relatedLabel } : {}),
    ...(decimalPlaces === undefined ? {} : { decimal_places: decimalPlaces }),
    ...(tooltip ? { tooltip } : {}),
    ...(defaultValue === undefined || defaultValue === null ? {} : { default_value: defaultValue }),
    ...(globalSet ? { global_picklist: globalSet } : {}),
    ...(autoNumber ? { auto_number: autoNumber } : {}),
    ...(upload ? { max_files: upload.maxFiles } : {}),
    ...(field.rollup ? { rollup: field.rollup } : {}),
    ...(field.subform ? { subform: field.subform } : {}),
    ...(formula
      ? {
          formula: {
            expression: formula.expression,
            returns: field.dataType,
            empty_as_zero: formula.blank === "zero",
          },
        }
      : {}),
    ...(field.picklist
      ? {
          options: field.picklist.slice(0, MAX_OPTIONS).map((option) => ({
            value: option.storedValue,
            label: option.displayValue,
            ...(option.color ? { color: option.color } : {}),
          })),
          ...(field.picklist.length > MAX_OPTIONS ? { options_in_all: field.picklist.length } : {}),
        }
      : {}),
  };
}
const MAX_OPTIONS = 500;

export const getFieldsWithID = defineTool({
  name: "getFieldsWithID",
  title: "Get a field",
  description:
    "One field with all its settings, options and its place in the layout. Read it before you change a field; getFields lists all fields of a module.",
  access: "read",
  input: z.strictObject({ module: moduleName, field: fieldInput }),
  module: ({ module }) => module,
  run: async (tools, { module, field }) => fullField(await readSetup(tools, module), field),
});

const options = z
  .array(z.strictObject({ label: optionLabel, color: colorInput }))
  .min(1)
  .max(500);
const shape = {
  label: labelInput,
  type: z.enum(KINDS),
  options: options.optional(),
  global_picklist: z.string().max(120).optional(),
  lookup_module: moduleName.optional(),
  ...settingsInput,
};
const column = z.strictObject({
  label: labelInput,
  type: z.enum([...SUBFORM_COLUMN_TYPES, "percent", "formula"]),
  options: options.optional(),
  lookup_module: shape.lookup_module,
  required: settingsInput.required,
  max_length: settingsInput.max_length,
  decimal_places: settingsInput.decimal_places,
  max_files: settingsInput.max_files,
  formula: settingsInput.formula,
  tooltip: settingsInput.tooltip,
  given: z.boolean().default(false),
});
const subform = z.strictObject({
  type: z.enum(["standard", "fixed"]).default("standard"),
  columns: z.array(column).min(1).max(MAX_SUBFORM_COLUMNS),
  max_rows: z.int().min(1).max(MAX_SUBFORM_ROWS).optional(),
  reorder: z.boolean().optional(),
  bulk_add: labelInput.optional().describe("Label of the lookup column used to add rows."),
  title: labelInput.optional().describe("Label of the column that names rows."),
  rows: z
    .array(z.record(labelInput, optionLabel))
    .max(MAX_FIXED_ROWS)
    .optional()
    .describe("Fixed rows, keyed by the given column label, with its option label as value."),
});
const rollup = z.strictObject({
  module: moduleName,
  field: fieldInput.describe("API name of the source lookup or subform."),
  function: z.enum(ROLLUP_FUNCTIONS),
  aggregate: fieldInput.optional(),
  subform: z.literal(true).optional(),
  criteria: z.looseObject({}).optional().describe("Wire criteria as in createCustomView."),
});
const creationFields = z.strictObject({
  ...shape,
  section: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Existing section name or ID; default is the first field section."),
  new_section: labelInput.optional().describe("Create a section with this label."),
  subform: brief(
    subform,
    z.looseObject({}),
    "Subform: type standard or fixed, columns [{label,type,...field settings,given?}], max_rows, reorder, bulk_add, title, and fixed rows [{columnLabel:optionLabel}].",
  ).optional(),
  rollup: rollup.optional(),
});
const creation = creationFields.refine(
  ({ section, new_section }) => !section || !new_section,
  "Supply section or new_section.",
);

function makeDraft(input: z.output<z.ZodObject<typeof shape>>, columnDraft = false): FieldDraft {
  checkApplies(input.type, input);
  const needs = settingsOf(input.type);
  const missing = {
    ...(needs.options && !input.options && !input.global_picklist
      ? { options: ["Give the options, or a global_picklist."] }
      : {}),
    ...(input.options && input.global_picklist
      ? { options: ["Give either options or a global_picklist."] }
      : {}),
    ...(needs.target && !input.lookup_module
      ? { lookup_module: ["Name the module the field leads to."] }
      : {}),
    ...(needs.formula && !input.formula ? { formula: ["Give the formula."] } : {}),
  };
  if (Object.keys(missing).length) throw new ValidationError(missing);
  const draft = withSettings(
    {
      ...withKind(newDraft("", input.lookup_module ?? "", columnDraft), input.type),
      label: input.label,
    },
    input,
  );
  return input.options
    ? {
        ...draft,
        options: input.options.map(({ label, color }) => ({
          ...newOption(label),
          ...(color ? { color } : {}),
        })),
      }
    : draft;
}

function subformDraft(draft: FieldDraft, input: z.output<typeof subform>): FieldDraft {
  const { columns, type, rows, max_rows, reorder } = input;
  if (type === "standard" && (rows || columns.some(({ given }) => given)))
    throw new ValidationError({ subform: ["Use rows and given columns only in a fixed subform."] });
  if (type === "fixed" && (input.bulk_add || max_rows !== undefined || reorder))
    throw new ValidationError({ subform: ["Fixed subforms cannot add or reorder rows."] });
  const drafted = columns.map(({ given, ...input }) => {
    if (given && input.type !== "picklist")
      throw new ValidationError({ subform: ["A given column must be a picklist."] });
    return newColumn(makeDraft(input, true), given);
  });
  const keyOf = (label: string | undefined, allowed: (kind: FieldKind) => boolean) => {
    if (!label) return "";
    const column = drafted.find(({ draft }) => sameText(draft.label, label));
    if (!column || !allowed(column.draft.kind))
      throw new ValidationError({ subform: [`Choose an eligible column instead of "${label}".`] });
    return column.key;
  };
  const rowValues = (values: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values).map(([label, value]) => {
        const column = drafted.find(({ draft, given }) => given && sameText(draft.label, label));
        const option = column?.draft.options.find(({ label }) => sameText(label, value));
        if (!column || !option)
          throw new ValidationError({
            subform: [`"${label}" must be a given column with an option "${value}".`],
          });
        return [column.key, option.key];
      }),
    );
  return {
    ...draft,
    subform: {
      ...draft.subform,
      type,
      columns: drafted,
      maxRows: max_rows?.toString() ?? draft.subform.maxRows,
      reorder: reorder ?? draft.subform.reorder,
      title: keyOf(input.title, (kind) => SUBFORM_TITLE_TYPES.has(kind)),
      bulkAdd: keyOf(input.bulk_add, (kind) => kind === "lookup"),
      rows: (rows ?? []).map((values) => ({ id: randomUUID(), values: rowValues(values) })),
    },
  };
}

async function draftCreation(
  tools: ToolContext,
  setup: ModuleSetup,
  input: z.output<typeof creation>,
) {
  checkApplies(input.type, input);
  let draft = makeDraft(input);
  const module = setup.effective.apiName;
  draft = await withSet(tools, module, draft, input.global_picklist);
  draft = withDefault(draft, input.default_value);
  if (input.type === "subform") {
    if (!input.subform) throw new ValidationError({ subform: ["Specify the subform columns."] });
    draft = subformDraft(draft, input.subform);
  }
  let criteria: ReturnType<typeof decodeCriteria> | undefined;
  if (input.type === "rollup") {
    const { rollup } = input;
    if (!rollup) throw new ValidationError({ rollup: ["Specify the rollup source and function."] });
    const fields =
      rollup.module === module
        ? setup.shown.fields
        : (await readModule(tools, rollup.module)).fields;
    const source = rollupSource(
      rollup,
      fields.filter(({ masked }) => !masked || masked.open),
    );
    criteria = rollup.criteria ? decodeCriteria(rollup.criteria) : undefined;
    const visible = new Set(source.map(({ apiName }) => apiName));
    const canRead = (one: ReturnType<typeof decodeCriteria>): boolean =>
      "group" in one ? one.group.every(canRead) : visible.has(one.field);
    if (criteria && !canRead(criteria))
      throw new ValidationError({ rollup: ["Use visible source fields in the criteria."] });
    const link = fields.find(
      ({ apiName, masked }) => apiName === rollup.field && (!masked || masked.open),
    );
    if (
      !link ||
      (rollup.subform ? rollup.module !== module || !link.subform : link.lookup?.module !== module)
    )
      throw new ValidationError({
        rollup: ["Use a visible subform of this module or a lookup that points to it."],
      });
    const type = rollupType(
      rollup.function,
      source.find(({ apiName }) => apiName === rollup.aggregate),
    );
    if (!type)
      throw new ValidationError({ rollup: ["Choose an aggregate field that fits the function."] });
    draft = {
      ...draft,
      rollup: {
        ...rollup,
        aggregate: rollup.aggregate ?? "",
        subform: rollup.subform ?? false,
        criteria: null,
      },
      rollupType: type,
    };
  }
  if (draft.kind === "formula") {
    const visible = new Set(
      setup.shown.fields.filter(({ masked }) => !masked || masked.open).map(({ id }) => id),
    );
    const problem = formulaError(
      draft,
      setup.effective.fields.filter(({ id }) => visible.has(id)),
      module,
    );
    if (problem) throw new ValidationError({}, translator("en")(problem.key, problem.values));
  }
  checkDraft(draft, setup);
  const retired = fixtureCustomizationPort().retiredFields(tools.ctx.orgId, module);
  const field = fieldOf(
    draft,
    [...setup.effective.fields, ...retired].map(({ apiName }) => apiName),
  );
  if (field.rollup && criteria) field.rollup = { ...field.rollup, criteria };
  return { field, ...(draft.renumber ? { renumber: true as const } : {}) };
}

const fieldList = z
  .array(brief(creation, z.looseObject({}), "Same field settings as a single field."))
  .min(1)
  .max(100);
const createInput = z
  .strictObject({
    module: moduleName,
    ...creationFields.partial().shape,
    fields: fieldList.optional(),
  })
  .refine(
    ({ module: _module, fields, ...single }) =>
      fields
        ? Object.keys(single).length === 0
        : Boolean(single.label && single.type && !(single.section && single.new_section)),
    "Supply fields, or one field with label and type. Use section or new_section.",
  );

export const createFields = defineTool({
  name: "createFields",
  ...builderWords("createFields"),
  access: "execute",
  effect: { destructive: false, idempotent: false },
  input: createInput,
  module: ({ module }) => module,
  async run(tools, { module: name, fields, ...single }) {
    const setup = await openSetup(tools, name);
    const module = setup.effective.apiName;
    const requested = fields ?? [single as z.output<typeof creation>];
    let layout = setup.layout;
    const staged: (CustomizationField & { custom: true })[] = [];
    const created: Awaited<ReturnType<typeof draftCreation>>[] = [];
    const sections = new Map<string, string>();
    for (const input of requested) {
      let section = input.section ? findSection(setup, setup.layout, input.section).id : undefined;
      if (input.new_section) {
        const key = input.new_section.toLocaleLowerCase("tr");
        section = sections.get(key);
        if (!section) {
          if (layout.sections.some(({ label }) => sameText(label, input.new_section ?? "")))
            throw new ValidationError({
              new_section: ["This section already exists. Use section."],
            });
          layout = addSection(layout, input.new_section);
          const last = layout.sections.at(-1);
          if (!last)
            throw new ValidationError({ new_section: ["The section could not be added."] });
          last.id = `${layout.id}:section:${randomUUID()}`;
          section = last.id;
          sections.set(key, section);
        }
      }
      if (section && !fieldSections(layout).some(({ id }) => id === section))
        throw new ValidationError({ section: ["Choose a section that can hold fields."] });
      const pending = await draftCreation(
        tools,
        {
          ...setup,
          shown: { ...setup.shown, fields: [...setup.shown.fields, ...staged] },
          effective: { ...setup.effective, fields: [...setup.effective.fields, ...staged] },
        },
        input,
      );
      created.push(pending);
      staged.push({
        ...pending.field,
        id: pending.field.apiName,
        lifecycle: "active",
        custom: true,
      });
      layout = withFieldPlaced(layout, pending.field.apiName, section);
    }
    const first = created[0];
    if (!first) throw new ValidationError({ fields: ["Supply at least one field."] });
    await setup.execute(
      fields
        ? { type: "fields.create", fields: created, layout }
        : { type: "field.create", ...first, layout },
    );
    const after = await readSetup(tools, module);
    if (fields)
      return {
        added: true,
        module,
        fields: created.map(({ field }) => {
          const saved = fullField(after, field.apiName);
          return { id: saved.id, field: field.apiName, type: saved.type, section: saved.section };
        }),
      };
    return { added: true, ...fullField(after, first.field.apiName) };
  },
});

const changedOptions = z
  .strictObject({
    add: z
      .array(
        z.strictObject({
          label: optionLabel,
          color: colorInput,
          before: storedValue
            .optional()
            .describe("Stored value of the option it goes in front of. Without it: at the end."),
        }),
      )
      .max(500)
      .optional(),
    change: z
      .array(
        z.strictObject({
          value: storedValue,
          label: optionLabel.optional().describe("New name; records keep the stored value."),
          color: colorInput,
        }),
      )
      .max(500)
      .optional(),
    remove: z
      .array(storedValue)
      .max(500)
      .optional()
      .describe("Refused while records or rules use one of them."),
  })
  .describe("What you do not name stays.");

function withOptions(
  draft: FieldDraft,
  { add = [], change = [], remove = [] }: z.output<typeof changedOptions>,
): FieldDraft {
  const known = new Set(draft.options.map(({ existing }) => existing?.storedValue));
  const asked = [
    ...change.map(({ value }) => value),
    ...remove,
    ...add.map(({ before }) => before),
  ];
  const unknown = asked.filter((value) => value !== undefined && !known.has(value));
  if (unknown.length)
    throw new ValidationError({
      options: unknown.map(
        (value) =>
          `There is no option with the stored value "${value}". getFieldsWithID lists them.`,
      ),
    });
  const options = draft.options
    .filter(({ existing }) => !existing || !remove.includes(existing.storedValue))
    .map((option) => {
      const next = change.find(({ value }) => value === option.existing?.storedValue);
      return next
        ? {
            ...option,
            label: next.label ?? option.label,
            ...(next.color ? { color: next.color } : {}),
          }
        : option;
    });
  for (const { label, color, before } of add) {
    const at = options.findIndex(({ existing }) => existing && existing.storedValue === before);
    options.splice(at < 0 ? options.length : at, 0, {
      ...newOption(label),
      ...(color ? { color } : {}),
    });
  }
  return { ...draft, options };
}

export const updateField = defineTool({
  name: "updateField",
  title: "Change a field",
  description:
    'Changes the settings of one field; what you leave out stays as it is. API name and type are fixed. To move or hide a field take updateLayout. Example, a pick list: {"module":"Leads","field":"Budget_Range","options":{"add":[{"label":"Middle","before":"High"}],"change":[{"value":"High","label":"Very high"}],"remove":["Low"]}}',
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: z.strictObject({
    module: moduleName,
    field: fieldInput,
    label: labelInput.optional(),
    options: changedOptions.optional(),
    global_picklist: z
      .string()
      .max(120)
      .nullable()
      .optional()
      .describe(
        "Id of the global picklist that gives the options from now on. null: a list of its own again, with the same options.",
      ),
    replace_values: z
      .record(storedValue, storedValue)
      .optional()
      .describe(
        "With a new global_picklist: by stored value of the field, the stored value of the global picklist that takes its place in the records.",
      ),
    ...settingsInput,
    ...againInput,
  }),
  module: ({ module }) => module,
  async run(tools, input) {
    const setup = await openSetup(tools, input.module);
    const module = setup.effective.apiName;
    const field = findField(setup, input.field);
    const kind = kindOf(field);
    checkApplies(kind, input, field);
    if (
      input.options &&
      (input.global_picklist || (field.globalSet && !("global_picklist" in input)))
    )
      throw new ValidationError({
        options: [
          "The values of a field on a global picklist are changed with updateGlobalPicklistById.",
        ],
      });
    if (input.formula?.returns && input.formula.returns !== field.dataType)
      throw new ValidationError({
        formula: [`The formula has to go on giving ${field.dataType}.`],
      });
    let draft = withSettings(draftOf(field, "", tools.ctx.timeZone), input);
    if (input.label) draft = { ...draft, label: input.label };
    draft = await withSet(tools, module, draft, input.global_picklist, input.replace_values);
    if (input.options) draft = withOptions(draft, input.options);
    draft = withDefault(draft, input.default_value);
    checkDraft(draft, setup);
    const properties = changesOf(draft, field);
    const changed = Object.keys(properties).length > 0 || draft.renumber;
    if (changed)
      await setup.execute({
        type: "field.patch",
        fieldId: field.id,
        properties: properties,
        ...(Object.keys(draft.replace).length ? { replaceValues: draft.replace } : {}),
        ...(draft.renumber ? { renumber: true } : {}),
      });
    return { changed, ...fullField(await readSetup(tools, module), field.id) };
  },
});
