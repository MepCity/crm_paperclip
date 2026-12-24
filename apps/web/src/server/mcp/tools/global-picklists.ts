import { schemaRevision } from "@crm/core/customization";
import { ValidationError } from "@crm/core/errors";
import type { PicklistOption } from "@crm/core/records";
import type { GlobalSetDetails, GlobalSetRow } from "@crm/core/records/global-set-service";
import { sameText } from "@crm/core/text";
import { z } from "zod";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { getGlobalSetService } from "@/lib/customization";
import {
  draftOfSet,
  emptySet,
  inputOf,
  removedValues,
  type SetDraft,
  setError,
  shownName,
  withLabels,
  withoutValue,
} from "@/modules/global-sets/set-draft";
import { noteSettings } from "@/server/audit-log/record";
import { defineTool, type ToolContext } from "../tool";
import { colorInput } from "./fields";
import { fieldInput, findField, openSetup } from "./module-setup";
import { moduleInput } from "./modules";
import { requireRight } from "./rights";

const t = (key: MessageKey) => translator("en")(key);
const idInput = z.string().min(1).max(120).describe("Id from getBulkGlobalPicklists.");
const valueLabel = z.string().trim().min(1).max(120);
const nameInput = z.string().trim().min(1).max(100);
/** The states of all countries are far more than one answer holds. */
const MAX_VALUES = 500;

const summary = (set: GlobalSetRow) => ({
  id: set.id,
  name: shownName(t, set),
  ...(set.description ? { description: set.description } : {}),
  ...(set.ready ? { ready_made: true } : {}),
  used_by: set.usedIn.flatMap(({ module, fields }) =>
    fields.map(({ label }) => `${module}: ${label}`),
  ),
});

const optionOf = ({ storedValue, displayValue, color }: PicklistOption) => ({
  value: storedValue,
  label: displayValue,
  ...(color ? { color } : {}),
});

const details = (set: GlobalSetDetails) => ({
  ...summary(set),
  alphabetical: set.alphabetical,
  values: set.values.slice(0, MAX_VALUES).map(optionOf),
  ...(set.values.length > MAX_VALUES ? { values_in_all: set.values.length } : {}),
  ...(set.unused.length ? { unused_values: set.unused.slice(0, MAX_VALUES).map(optionOf) } : {}),
});

export const getBulkGlobalPicklists = defineTool({
  name: "getBulkGlobalPicklists",
  title: "List global picklists",
  description:
    "The global picklists of the organization, that is lists of values several pick lists share, and the fields that use them.",
  access: "read",
  input: z.strictObject({}),
  async run(tools) {
    await requireRight(tools, "moduleCustomization");
    return { global_picklists: (await getGlobalSetService(tools.ctx).list()).map(summary) };
  },
});

export const getSingleGlobalPicklists = defineTool({
  name: "getSingleGlobalPicklists",
  title: "Get a global picklist",
  description: "One global picklist with its values: stored value, name and color.",
  access: "read",
  input: z.strictObject({ id: idInput }),
  async run(tools, { id }) {
    await requireRight(tools, "moduleCustomization");
    return details(await getGlobalSetService(tools.ctx).read(id));
  },
});

const note = ({ ctx }: ToolContext, action: "created" | "updated", id: string, name: string) =>
  noteSettings(ctx, { area: "global_sets", action, targetId: id, targetName: name });

function checked(draft: SetDraft): SetDraft {
  const error = setError(draft);
  if (error) throw new ValidationError({}, translator("en")(error.key, error.values));
  return draft;
}

const withColor = (draft: SetDraft, label: string, color: z.output<typeof colorInput>): SetDraft =>
  color
    ? {
        ...draft,
        colors: true,
        values: draft.values.map((one) => (sameText(one.label, label) ? { ...one, color } : one)),
      }
    : draft;

export const createGlobalPicklist = defineTool({
  name: "createGlobalPicklist",
  title: "Add a global picklist",
  description:
    'Makes a global picklist from the values you give, or turns the pick list of a module into one: with from_field the values of that field move into the new list, which the field then uses. Other fields join it with updateField and global_picklist. Example: {"name":"Regions","from_field":{"module":"Leads","field":"Region"}}',
  access: "execute",
  effect: { destructive: false, idempotent: false },
  input: z.strictObject({
    name: nameInput,
    values: z
      .array(z.strictObject({ label: valueLabel, color: colorInput }))
      .min(1)
      .max(1000)
      .optional(),
    from_field: z.strictObject({ module: moduleInput, field: fieldInput }).optional(),
    description: z.string().trim().max(500).optional().describe("Not together with from_field."),
    alphabetical: z
      .boolean()
      .optional()
      .describe("Sorts by name instead of your order. Not together with from_field."),
  }),
  async run(tools, { name, values, from_field: from, description, alphabetical }) {
    await requireRight(tools, "moduleCustomization");
    const service = getGlobalSetService(tools.ctx);
    if (!values === !from)
      throw new ValidationError({ values: ["Give either values or from_field."] });
    let id: string;
    if (from) {
      if (description !== undefined || alphabetical !== undefined)
        throw new ValidationError({
          from_field: [
            "Set description and alphabetical afterwards with updateGlobalPicklistById.",
          ],
        });
      const setup = await openSetup(tools, from.module);
      const field = findField(setup, from.field);
      const revision = schemaRevision(setup.effective);
      id = await service.createFromField(setup.effective.apiName, field.id, revision, { name });
    } else {
      const list = values ?? [];
      const draft = list.reduce<SetDraft>(
        (current, { label, color }) => withColor(current, label, color),
        {
          ...emptySet(list.map(({ label }) => label)),
          name,
          description: description ?? "",
          alphabetical: alphabetical ?? false,
        },
      );
      id = await service.create(inputOf(checked(draft)));
    }
    await note(tools, "created", id, name);
    return { added: true, ...details(await service.read(id)) };
  },
});

export const updateGlobalPicklistById = defineTool({
  name: "updateGlobalPicklistById",
  title: "Change a global picklist",
  description:
    'Changes a global picklist and with it every field that uses it; what you leave out stays. A value that records hold can only go when another one takes its place. Example: {"id":"Regions","add_values":[{"label":"South"}],"change_values":[{"value":"N","label":"North"}],"remove_values":[{"value":"Old","replace_with":"South"}]}',
  access: "execute",
  effect: { destructive: true, idempotent: false },
  input: z.strictObject({
    id: idInput,
    name: nameInput.optional(),
    description: z.string().trim().max(500).optional(),
    alphabetical: z.boolean().optional(),
    add_values: z
      .array(z.strictObject({ label: valueLabel, color: colorInput }))
      .max(1000)
      .optional(),
    change_values: z
      .array(
        z.strictObject({
          value: z.string().min(1).describe("Stored value, which stays."),
          label: valueLabel.optional(),
          color: colorInput,
        }),
      )
      .max(1000)
      .optional(),
    remove_values: z
      .array(
        z.strictObject({
          value: z.string().min(1).describe("Stored value."),
          replace_with: z
            .string()
            .min(1)
            .optional()
            .describe("Stored value or name of the one that takes its place in the records."),
        }),
      )
      .max(1000)
      .optional(),
  }),
  async run(tools, input) {
    await requireRight(tools, "moduleCustomization");
    const service = getGlobalSetService(tools.ctx);
    const set = await service.read(input.id);
    const { add_values: add = [], change_values: change = [], remove_values: remove = [] } = input;
    const known = new Set(set.values.map(({ storedValue }) => storedValue));
    const unknown = [...change, ...remove].filter(({ value }) => !known.has(value));
    if (unknown.length)
      throw new ValidationError({
        values: unknown.map(({ value }) => `There is no stored value "${value}" in this list.`),
      });
    let draft: SetDraft = {
      ...draftOfSet(set),
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.alphabetical === undefined ? {} : { alphabetical: input.alphabetical }),
    };
    draft = {
      ...draft,
      colors: draft.colors || change.some(({ color }) => color),
      values: draft.values.map((one) => {
        const next = change.find(({ value }) => value === one.value);
        return next
          ? { ...one, label: next.label ?? one.label, ...(next.color ? { color: next.color } : {}) }
          : one;
      }),
    };
    for (const { value } of remove) {
      const key = draft.values.find((one) => one.value === value)?.key;
      if (key) draft = withoutValue(draft, key);
    }
    draft = withLabels(
      draft,
      add.map(({ label }) => label),
    ).draft;
    for (const { label, color } of add) draft = withColor(draft, label, color);
    const replace = Object.fromEntries(
      remove.flatMap(({ value, replace_with: to }) => (to === undefined ? [] : [[value, to]])),
    );
    const impacts = await service.impact(set.id, removedValues(set, checked(draft)));
    const open = impacts.filter(
      ({ value, records, uses }) => !uses.length && records && !replace[value],
    );
    if (open.length)
      throw new ValidationError({
        remove_values: open.map(
          ({ value, records }) =>
            `${records} records hold "${value}". Name the value that takes its place in replace_with.`,
        ),
      });
    await service.save(set.id, set.revision, inputOf(draft, replace));
    await note(tools, "updated", set.id, draft.name);
    return { changed: true, ...details(await service.read(set.id)) };
  },
});
