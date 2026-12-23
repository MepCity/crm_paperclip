import type { FieldDefinition, ListView, ModuleMetadata } from "../../contract";
import { MADE_NAME_FIELD, madePluralLabel } from "../../made-modules";

const views = (create: boolean, edit = create, quickCreate = false) => ({
  view: true,
  create,
  edit,
  quickCreate,
});
const field = (
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
  rest: Partial<FieldDefinition> = {},
): FieldDefinition => ({
  apiName,
  label,
  dataType,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: views(false),
  ...rest,
});

/** The fields every made module starts with, as the reference offers them. */
const FIELDS: readonly FieldDefinition[] = [
  field("Record_Image", "Image", "profileimage", { maxLength: 255, views: views(true) }),
  field(MADE_NAME_FIELD, "Name", "text", {
    required: true,
    maxLength: 120,
    massUpdate: true,
    views: views(true, true, true),
  }),
  field("Owner", "Owner", "ownerlookup", { maxLength: 120, views: views(true) }),
  field("Email", "Email", "email", { maxLength: 100, views: views(true, true, true) }),
  field("Secondary_Email", "Secondary Email", "email", { maxLength: 100, views: views(true) }),
  field("Created_By", "Created By", "ownerlookup", { maxLength: 120 }),
  field("Modified_By", "Modified By", "ownerlookup", { maxLength: 120 }),
  field("Created_Time", "Created Time", "datetime", { maxLength: 120 }),
  field("Modified_Time", "Modified Time", "datetime", { maxLength: 120 }),
  field("Last_Activity_Time", "Last Activity Time", "datetime", { maxLength: 120 }),
  field("Email_Opt_Out", "Email Opt Out", "boolean", {
    maxLength: 5,
    massUpdate: true,
    views: views(true),
  }),
  field("Tag", "Tag", "text", { maxLength: 2000 }),
  field("id", "Record Id", "bigint", { readOnly: true, maxLength: 18 }),
  field("Locked__s", "Locked", "boolean", {
    readOnly: true,
    maxLength: 5,
    views: { ...views(false), view: false },
  }),
];

const LEFT = [MADE_NAME_FIELD, "Email", "Created_By", "Created_Time", "Email_Opt_Out", "Tag"];
const RIGHT = [
  "Owner",
  "Secondary_Email",
  "Modified_By",
  "Modified_Time",
  "Last_Activity_Time",
  "id",
];

const view = (id: string, name: string, rest: Partial<ListView> = {}): ListView => ({
  id,
  name,
  systemDefined: true,
  isDefault: false,
  columns: [MADE_NAME_FIELD, "Email", "Owner", "Modified_Time"],
  criteria: null,
  sort: null,
  ...rest,
});

/** Section labels as they stand until the organization's own snapshot replaces the layout. */
export function madeMetadata(module: string): ModuleMetadata {
  return {
    apiName: module,
    singularLabel: module,
    pluralLabel: madePluralLabel(module),
    businessCardFields: ["Owner", "Email", "Modified_Time"],
    fields: FIELDS,
    layout: [
      {
        label: `${module} Image`,
        columnCount: 1,
        columns: [["Record_Image"]],
        fields: ["Record_Image"],
      },
      {
        label: `${module} Information`,
        columnCount: 2,
        columns: [LEFT, RIGHT],
        fields: [...LEFT, ...RIGHT],
      },
    ],
  };
}

export function madeViews(module: string): readonly ListView[] {
  const plural = madePluralLabel(module);
  const id = module.toLowerCase();
  return [
    view(`all-${id}`, `All ${plural}`, { isDefault: true }),
    view(`my-${id}`, `My ${plural}`, {
      criteria: { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } },
    }),
    view(`all-locked-${id}`, `All Locked ${plural}`, {
      criteria: { field: "Locked__s", comparator: "equal", value: true },
    }),
  ];
}
