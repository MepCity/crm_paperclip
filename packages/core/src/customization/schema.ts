import { z } from "zod";
import { ValidationError } from "../errors";
import type { Criteria } from "../records/contract";
import { MAX_FIELD_IMAGES } from "../records/files";
import { RELATED_LIST_COLUMN_LIMIT } from "../records/related-list-ids";
import { ROLLUP_FUNCTIONS } from "../records/rollup";
import { MAX_SUBFORM_ROWS, SUBFORM_COLUMN_TYPES } from "../records/subform";
import { RULE_OCCASIONS } from "../records/validation-rules";
import { BUSINESS_CARD_LIMIT, PICKLIST_COLORS } from "./field-types";

const id = z.string().min(1);
const dataType = z.enum([
  "multireminder",
  "ALARM",
  "RRULE",
  "autonumber",
  "text",
  "textarea",
  "address",
  "email",
  "phone",
  "website",
  "picklist",
  "integer",
  "currency",
  "boolean",
  "date",
  "datetime",
  "double",
  "bigint",
  "lookup",
  "ownerlookup",
  "profileimage",
  "multi_module_lookup",
  "subform",
  "multiselectpicklist",
  "multiselectlookup",
  "imageupload",
  "fileupload",
]);
const option = z.strictObject({
  displayValue: id,
  storedValue: id,
  color: z.enum(PICKLIST_COLORS).optional(),
  stage: z
    .strictObject({
      probability: z.number().min(0).max(100),
      forecastCategory: id,
      category: z.enum(["Open", "Closed Won", "Closed Lost"]),
    })
    .optional(),
});
const formula = z.strictObject({
  expression: z.string(),
  blank: z.enum(["empty", "zero"]),
  autoRefresh: z.literal(true).optional(),
});
const upload = z.strictObject({ maxFiles: z.int().min(1).max(MAX_FIELD_IMAGES) });
const subform = z.strictObject({
  type: z.enum(["standard", "fixed"]),
  columns: z
    .array(
      z.strictObject({
        apiName: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
        label: z.string().trim().min(1).max(100),
        dataType: z.enum(SUBFORM_COLUMN_TYPES),
        required: z.literal(true).optional(),
        maxLength: z.int().positive().optional(),
        decimalPlaces: z.int().min(0).max(9).optional(),
        percent: z.literal(true).optional(),
        picklist: z.array(option).optional(),
        lookup: z.strictObject({ module: id }).optional(),
        formula: formula.optional(),
        tooltip: z.string().max(255).optional(),
        given: z.literal(true).optional(),
        upload: upload.optional(),
      }),
    )
    .min(1),
  maxRows: z.int().min(1).max(MAX_SUBFORM_ROWS),
  reorder: z.boolean(),
  bulkAdd: id.optional(),
  title: id.optional(),
  rows: z.array(z.strictObject({ id, values: z.record(id, id) })).optional(),
  removed: z.array(id).optional(),
});
const flags = z.strictObject({
  view: z.boolean(),
  create: z.boolean(),
  edit: z.boolean(),
  quickCreate: z.boolean(),
});
export const propertiesSchema = z.strictObject({
  label: id,
  required: z.boolean(),
  readOnly: z.boolean(),
  maxLength: z.int().positive().optional(),
  picklist: z.array(option).optional(),
  globalSet: id.nullable().optional(),
  historyTracking: z
    .strictObject({
      enabled: z.boolean(),
      label: z.string().trim().min(1).max(100),
      fields: z.array(id).max(10),
      apiName: id.optional(),
    })
    .optional(),
  views: flags,
  unique: z.boolean().optional(),
  defaultValue: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()])
    .optional(),
  tooltip: z.string().max(255).optional(),
  health: z.boolean().optional(),
  decimalPlaces: z.int().min(0).max(9).optional(),
  autoNumber: z
    .strictObject({
      prefix: z.string().max(50),
      start: z.int().min(0),
      suffix: z.string().max(50),
    })
    .optional(),
  radio: z
    .strictObject({ style: z.enum(["radio", "group"]), show: z.enum(["all", "selected"]) })
    .optional(),
  formula: formula.optional(),
  rollup: z
    .strictObject({
      module: id,
      field: id,
      function: z.enum(ROLLUP_FUNCTIONS),
      aggregate: id.optional(),
      criteria: z.lazy(() => criteriaSchema).optional(),
      subform: z.literal(true).optional(),
    })
    .optional(),
  subform: subform.optional(),
  upload: upload.optional(),
  relatedLabel: z.string().trim().min(1).max(100).optional(),
});
export const conversionMappingSchema = z.partialRecord(
  z.enum(["Accounts", "Contacts", "Deals"]),
  z.record(id, id.nullable()),
);
export const fieldSchema = propertiesSchema.extend({
  // Only a change can take a field off its set.
  globalSet: id.optional(),
  id,
  apiName: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
  dataType,
  lifecycle: z.enum(["active", "retired"]),
  unique: z.boolean(),
  massUpdate: z.boolean(),
  acceptsJsonArray: z.boolean().optional(),
  encrypted: z.boolean().optional(),
  percent: z.literal(true).optional(),
  lookup: z.strictObject({ module: id, modules: z.array(id).optional() }).optional(),
});
export const layoutSchema = z.strictObject({
  id,
  label: id,
  isDefault: z.boolean(),
  sections: z.array(
    z.strictObject({
      id,
      label: id,
      columnCount: z.int().positive(),
      columns: z.array(z.array(id)),
      fields: z.array(id),
    }),
  ),
});
export const businessCardSchema = z.strictObject({
  layoutId: id,
  shown: z.boolean(),
  fields: z
    .array(id)
    .max(BUSINESS_CARD_LIMIT)
    .refine((fields) => new Set(fields).size === fields.length),
});
export const comparatorSchema = z.enum([
  "equal",
  "contains",
  "not_contains",
  "less_equal",
  "not_equal",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_not_empty",
  "less_than",
  "greater_than",
  "greater_equal",
  "between",
  "not_between",
]);
// The existing query engine performs type/operator/token validation after ID translation.
export const criteriaSchema: z.ZodType<Criteria> = z.lazy(() =>
  z.union([
    z.strictObject({ groupOperator: z.enum(["and", "or"]), group: z.array(criteriaSchema).min(1) }),
    z.strictObject({
      field: id,
      comparator: comparatorSchema,
      value: z.json(),
    }),
  ]),
);
export const viewSchema = z.strictObject({
  id,
  name: id,
  systemDefined: z.boolean(),
  isDefault: z.boolean(),
  columns: z.array(id),
  criteria: criteriaSchema.nullable(),
  sort: z.strictObject({ field: id, order: z.enum(["asc", "desc"]) }).nullable(),
});
export const MAX_RULE_MESSAGE = 250;
const ruleStamp = {
  createdBy: id,
  createdTime: z.iso.datetime(),
  modifiedBy: id,
  modifiedTime: z.iso.datetime(),
};
export const validationRuleSchema = z.strictObject({
  id,
  field: id,
  criteria: criteriaSchema,
  message: z.string().trim().min(1).max(MAX_RULE_MESSAGE),
  executesOn: z.enum(RULE_OCCASIONS),
  active: z.boolean(),
  ...ruleStamp,
});
export const MAX_RULE_NAME = 100;
export const layoutRuleSchema = z.strictObject({
  id,
  name: z.string().trim().min(1).max(MAX_RULE_NAME),
  description: z.string().trim().max(MAX_RULE_MESSAGE),
  primaryField: id,
  conditions: z
    .array(
      z.strictObject({
        criteria: criteriaSchema,
        showFields: z.array(id),
        showSections: z.array(id),
        requireFields: z.array(id),
      }),
    )
    .min(1),
  active: z.boolean(),
  ...ruleStamp,
});
export const fieldDependencySchema = z.strictObject({
  id,
  parent: id,
  child: id,
  values: z.record(id, z.array(id)),
  ...ruleStamp,
});
export const pipelineSchema = z.strictObject({
  id,
  name: id,
  storedValue: id,
  isDefault: z.boolean(),
  stages: z.array(id).min(1),
  ...ruleStamp,
});
export const baselineSchema = z.strictObject({
  apiName: id,
  version: id,
  singularLabel: id,
  pluralLabel: id,
  fields: z.array(
    fieldSchema.extend({
      apiName: z.string().regex(/^\$?[A-Za-z][A-Za-z0-9_]*$/),
      customizable: z.array(
        z.enum([
          "label",
          "required",
          "readOnly",
          "maxLength",
          "picklist",
          "globalSet",
          "historyTracking",
          "views",
          "unique",
          "defaultValue",
          "tooltip",
          "health",
          "decimalPlaces",
          "autoNumber",
          "radio",
          "formula",
          "rollup",
          "relatedLabel",
          "subform",
          "upload",
        ]),
      ),
      serverValue: z.boolean(),
      productLines: z.literal(true).optional(),
      systemRequired: z.boolean(),
    }),
  ),
  layouts: z.array(layoutSchema),
  views: z.array(viewSchema),
  reservedApiNames: z.array(id),
  yieldingFields: z.array(id).optional(),
  externalCriteriaFields: z.array(id),
  customFieldTypes: z.array(dataType),
  supportedColumnCounts: z.array(z.int().positive()).min(1),
  capabilities: z.record(id, z.boolean()),
  engineCapabilities: z.record(id, z.boolean()),
});
export const relatedListIdSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,159}$/);
export const relatedListColumnSelectionSchema = z.strictObject({
  module: id.max(100),
  fields: z
    .array(id)
    .min(1)
    .max(RELATED_LIST_COLUMN_LIMIT)
    .refine((fields) => new Set(fields).size === fields.length),
});
const relatedListColumnsSchema = z.record(relatedListIdSchema, relatedListColumnSelectionSchema);
export const sortSchema = z.strictObject({ field: id, order: z.enum(["asc", "desc"]) });
const relatedListSortsSchema = z.record(
  relatedListIdSchema,
  sortSchema.extend({ module: id.max(100) }),
);

export const patchSchema = z.strictObject({
  moduleProperties: z
    .strictObject({ singularLabel: id.optional(), pluralLabel: id.optional() })
    .optional(),
  retireFields: z.array(id).optional(),
  renumber: z.strictObject({ fieldIds: z.array(id), timeZone: id }).optional(),
  restoreFields: z.array(id).optional(),
  replaceValues: z.record(id, z.record(id, id)).optional(),
  addFields: z.array(fieldSchema).optional(),
  fieldPatches: z
    .record(
      id,
      propertiesSchema
        .partial()
        .refine((value) => Object.values(value).every((entry) => entry !== undefined)),
    )
    .optional(),
  layouts: z.array(layoutSchema).optional(),
  views: z.array(viewSchema).optional(),
  conversionMapping: conversionMappingSchema.optional(),
  businessCard: businessCardSchema.optional(),
  relatedListColumns: relatedListColumnsSchema.optional(),
  relatedListSorts: relatedListSortsSchema.optional(),
  validationRules: z.array(validationRuleSchema).optional(),
  layoutRules: z.array(layoutRuleSchema).optional(),
  fieldDependencies: z.array(fieldDependencySchema).optional(),
  pipelines: z.array(pipelineSchema).optional(),
});
export const snapshotSchema = z.strictObject({
  moduleProperties: z
    .strictObject({ singularLabel: id.optional(), pluralLabel: id.optional() })
    .optional(),
  baselineVersion: id,
  revision: z.int().nonnegative(),
  fields: z.array(fieldSchema),
  fieldPatches: z.record(
    id,
    propertiesSchema
      .partial()
      .refine((value) => Object.values(value).every((entry) => entry !== undefined)),
  ),
  layouts: z.array(layoutSchema).optional(),
  views: z.array(viewSchema).optional(),
  conversionMapping: conversionMappingSchema.optional(),
  businessCard: businessCardSchema.optional(),
  relatedListColumns: relatedListColumnsSchema.optional(),
  relatedListSorts: relatedListSortsSchema.optional(),
  validationRules: z.array(validationRuleSchema).optional(),
  layoutRules: z.array(layoutRuleSchema).optional(),
  fieldDependencies: z.array(fieldDependencySchema).optional(),
  pipelines: z.array(pipelineSchema).optional(),
});
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ValidationError({
      customization: ["Invalid metadata shape or unsupported property."],
    });
  return result.data;
}
