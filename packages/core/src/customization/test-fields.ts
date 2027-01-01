import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";

const views = { view: true, create: true, edit: true, quickCreate: true };
export const fieldBase = {
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views,
};
export type NewField = Extract<CustomizationCommand, { type: "field.create" }>["field"];
export const fieldOptions = (...names: string[]) =>
  names.map((name) => ({ displayValue: `${name} label`, storedValue: name }));

/** One field of every type an organization can add. */
export const everyField: NewField[] = [
  { ...fieldBase, apiName: "Note", label: "Note", dataType: "text", maxLength: 10, unique: true },
  { ...fieldBase, apiName: "Memo", label: "Memo", dataType: "textarea" },
  { ...fieldBase, apiName: "Mail", label: "Mail", dataType: "email" },
  { ...fieldBase, apiName: "Line", label: "Line", dataType: "phone" },
  { ...fieldBase, apiName: "Link", label: "Link", dataType: "website" },
  { ...fieldBase, apiName: "Count", label: "Count", dataType: "integer", defaultValue: 3 },
  { ...fieldBase, apiName: "Ratio", label: "Ratio", dataType: "double", decimalPlaces: 2 },
  { ...fieldBase, apiName: "Share", label: "Share", dataType: "double", percent: true },
  { ...fieldBase, apiName: "Cost", label: "Cost", dataType: "currency" },
  { ...fieldBase, apiName: "Serial", label: "Serial", dataType: "bigint" },
  { ...fieldBase, apiName: "Checked", label: "Checked", dataType: "boolean", defaultValue: true },
  { ...fieldBase, apiName: "Day", label: "Day", dataType: "date", defaultValue: `\${TODAY}` },
  { ...fieldBase, apiName: "Moment", label: "Moment", dataType: "datetime" },
  {
    ...fieldBase,
    apiName: "Choice",
    label: "Choice",
    dataType: "picklist",
    picklist: fieldOptions("a", "b"),
  },
  {
    ...fieldBase,
    apiName: "Grade",
    label: "Grade",
    dataType: "picklist",
    picklist: fieldOptions("gold", "silver"),
    radio: { style: "radio", show: "all" },
  },
  {
    ...fieldBase,
    apiName: "Choices",
    label: "Choices",
    dataType: "multiselectpicklist",
    acceptsJsonArray: true,
    picklist: fieldOptions("x", "y", "z"),
  },
  {
    ...fieldBase,
    apiName: "Product",
    label: "Product",
    dataType: "lookup",
    lookup: { module: "Products" },
  },
  {
    ...{ ...fieldBase, massUpdate: false },
    apiName: "Partners",
    label: "Partners",
    dataType: "multiselectlookup",
    acceptsJsonArray: true,
    lookup: { module: "Accounts" },
    relatedLabel: "Partner of",
  },
  {
    ...{ ...fieldBase, massUpdate: false },
    apiName: "Photos",
    label: "Photos",
    dataType: "imageupload",
    acceptsJsonArray: true,
    upload: { maxFiles: 3 },
  },
  {
    ...{ ...fieldBase, massUpdate: false },
    apiName: "Papers",
    label: "Papers",
    dataType: "fileupload",
    acceptsJsonArray: true,
    upload: { maxFiles: 2 },
  },
  { ...fieldBase, apiName: "Engineer", label: "Engineer", dataType: "ownerlookup" },
  {
    ...fieldBase,
    apiName: "Number",
    label: "Number",
    dataType: "autonumber",
    readOnly: true,
    autoNumber: { prefix: "K-", start: 7, suffix: "/26" },
  },
  {
    ...{ ...fieldBase, readOnly: true, massUpdate: false },
    apiName: "Total",
    label: "Total",
    dataType: "currency",
    formula: { expression: `\${Cost} * \${Count}`, blank: "empty" },
  },
];

/** Adds fields to a module the way the settings do; for tests of what shows them. */
export async function addTestFields(
  ctx: OrgContext,
  module: string,
  fields: readonly NewField[] = everyField,
): Promise<void> {
  const records = createFixtureRecordService(ctx);
  const port = fixtureCustomizationPort();
  const service = new CustomizationService(ctx, port, true);
  for (const field of fields) {
    const expectedRevision = (await records.getModuleProjection(module)).revision;
    const [current] = (await port.readEffective(ctx.orgId, module)).layouts;
    if (!current) throw new Error("Missing layout.");
    // At the end of the first section that is not the record's picture, as the settings do.
    const target = current.sections.findIndex((section) => !/ Image$/.test(section.label));
    const layout = {
      ...current,
      sections: current.sections.map((section, index) =>
        index !== target
          ? section
          : {
              ...section,
              fields: [...section.fields, field.apiName],
              columns: section.columns.map((column, at) =>
                at ? column : [...column, field.apiName],
              ),
            },
      ),
    };
    const command = { type: "field.create", field, layout } as const;
    await service.execute(module, { expectedRevision, command }, [command.type]);
  }
}

/** Deletes a field the way the settings do: off the layout and out of use in one step. */
export async function retireTestField(
  ctx: OrgContext,
  module: string,
  apiName: string,
): Promise<void> {
  const { fields, revision } = await createFixtureRecordService(ctx).getModuleProjection(module);
  const fieldId = fields.find((field) => field.apiName === apiName)?.id ?? "";
  const port = fixtureCustomizationPort();
  const [current] = (await port.readEffective(ctx.orgId, module)).layouts;
  if (!current) throw new Error("Missing layout.");
  const others = (ids: readonly string[]) => ids.filter((id) => id !== fieldId);
  const layout = {
    ...current,
    sections: current.sections.map((section) => ({
      ...section,
      fields: others(section.fields),
      columns: section.columns.map(others),
    })),
  };
  const command = { type: "field.retire", fieldId, layout } as const;
  await new CustomizationService(ctx, port, true).execute(
    module,
    { expectedRevision: revision, command },
    [command.type],
  );
}

/** Makes one list follow another the way the settings do. */
export async function mapTestFields(
  ctx: OrgContext,
  module: string,
  [parent, child]: readonly [string, string],
  values: Record<string, string[]>,
): Promise<void> {
  const { fields, revision } = await createFixtureRecordService(ctx).getModuleProjection(module);
  const idOf = (apiName: string) => fields.find((field) => field.apiName === apiName)?.id ?? "";
  const command = {
    type: "fieldDependency.save",
    rule: { parent: idOf(parent), child: idOf(child), values },
  } as const;
  await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    module,
    { expectedRevision: revision, command },
    [command.type],
  );
}

/** Adds options to a list the way the settings do. */
export async function addTestOptions(
  ctx: OrgContext,
  module: string,
  apiName: string,
  ...names: string[]
): Promise<void> {
  const { fields, revision } = await createFixtureRecordService(ctx).getModuleProjection(module);
  const field = fields.find((candidate) => candidate.apiName === apiName);
  const command = {
    type: "field.patch",
    fieldId: field?.id ?? "",
    properties: { picklist: [...(field?.picklist ?? []), ...fieldOptions(...names)] },
  } as const;
  await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    module,
    { expectedRevision: revision, command },
    [command.type],
  );
}

/** Gives an option another name the way the settings do; its stored value stays. */
export async function renameTestOption(
  ctx: OrgContext,
  module: string,
  apiName: string,
  storedValue: string,
  displayValue: string,
): Promise<void> {
  const { fields, revision } = await createFixtureRecordService(ctx).getModuleProjection(module);
  const field = fields.find((candidate) => candidate.apiName === apiName);
  const command = {
    type: "field.patch",
    fieldId: field?.id ?? "",
    properties: {
      picklist: (field?.picklist ?? []).map((option) =>
        option.storedValue === storedValue ? { ...option, displayValue } : option,
      ),
    },
  } as const;
  await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    module,
    { expectedRevision: revision, command },
    [command.type],
  );
}
