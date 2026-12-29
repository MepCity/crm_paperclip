import { z } from "zod";
import { MAX_FIELD_API_NAME } from "../records/address-fields";
import { ADDABLE_FIELD_TYPES, MAX_OPTION_LENGTH } from "./field-types";
import { MAX_SET_NAME } from "./global-sets";
import {
  businessCardSchema,
  conversionMappingSchema,
  fieldDependencySchema,
  fieldSchema,
  layoutRuleSchema,
  layoutSchema,
  propertiesSchema,
  relatedListColumnSelectionSchema,
  relatedListIdSchema,
  sortSchema,
  validationRuleSchema,
} from "./schema";

const id = z.string().min(1);
/** What the field dialog lets anyone type; stored built-in definitions are not bound by it. */
const MAX_LABEL = 100;
const MAX_MODULE_NAME = 50;
const option = propertiesSchema.shape.picklist.unwrap().element;
const typed = {
  label: id.max(MAX_LABEL),
  picklist: z
    .array(
      option.extend({
        displayValue: id.max(MAX_OPTION_LENGTH),
        storedValue: id.max(MAX_OPTION_LENGTH),
      }),
    )
    .optional(),
};
const propertyPatch = propertiesSchema
  .extend(typed)
  .partial()
  .refine((value) => Object.values(value).every((entry) => entry !== undefined));
export const fieldApiNameSchema = fieldSchema.shape.apiName
  .max(MAX_FIELD_API_NAME)
  .refine((name) => !(name in Object.prototype));

const newField = fieldSchema.omit({ id: true, lifecycle: true, encrypted: true }).extend({
  ...typed,
  // Every stored record object already answers to `constructor` or `toString`.
  apiName: fieldSchema.shape.apiName.refine((name) => !(name in Object.prototype)),
  dataType: z.enum(ADDABLE_FIELD_TYPES),
});
const fieldNameFits = ({ apiName, dataType }: z.infer<typeof newField>) =>
  dataType === "address" || apiName.length <= MAX_FIELD_API_NAME;
export const newFieldSchema = newField.refine(fieldNameFits, { path: ["apiName"] });
export const layoutRuleInputSchema = layoutRuleSchema.pick({
  name: true,
  description: true,
  primaryField: true,
  conditions: true,
  active: true,
});
const layout = { layout: layoutSchema.optional() };
const createField = {
  field: newFieldSchema,
  renumber: z.literal(true).optional(),
};
const patchField = {
  fieldId: id,
  properties: propertyPatch,
  /** The option of the set that takes the place of one of the field's own, by stored value. */
  replaceValues: z.record(id, id).optional(),
  renumber: z.literal(true).optional(),
};
const fieldCreation = z.strictObject(createField);
export const customizationCommandSchema = z.discriminatedUnion("type", [
  fieldCreation.extend({
    type: z.literal("field.create"),
    /** Shows the field in the first section, for a caller that has not read the layout. */
    placed: z.literal(true).optional(),
    ...layout,
  }),
  z.strictObject({
    type: z.literal("fields.create"),
    fields: z.array(fieldCreation).min(1).max(100),
    layout: layoutSchema,
  }),
  z.strictObject({ type: z.literal("field.patch"), ...patchField, ...layout }),
  z.strictObject({ type: z.literal("field.rename"), fieldId: id, apiName: z.string() }),
  z.strictObject({ type: z.literal("field.retire"), fieldId: id, ...layout }),
  z.strictObject({ type: z.literal("field.restore"), fieldId: id, ...layout }),
  z.strictObject({
    type: z.literal("module.patch"),
    properties: z
      .strictObject({
        singularLabel: z.string().trim().min(1).max(MAX_MODULE_NAME).optional(),
        pluralLabel: z.string().trim().min(1).max(MAX_MODULE_NAME).optional(),
        defaultLayoutId: id.optional(),
      })
      .refine(
        (value) =>
          Object.keys(value).length > 0 &&
          Object.values(value).every((entry) => entry !== undefined),
      ),
  }),
  z.strictObject({ type: z.literal("layout.patch"), layout: layoutSchema }),
  z.strictObject({
    type: z.literal("layout.save"),
    layout: layoutSchema,
    create: z.array(
      z.strictObject({
        tempId: id,
        ...createField,
        field: newField
          .extend({ label: typed.label.trim().min(1) })
          .refine(fieldNameFits, { path: ["apiName"] }),
      }),
    ),
    patch: z.array(
      z.strictObject({
        ...patchField,
        properties: propertyPatch.safeExtend({ label: typed.label.trim().min(1).optional() }),
        setName: z.string().trim().min(1).max(MAX_SET_NAME).optional(),
      }),
    ),
    retire: z.array(id),
    restore: z.array(id).optional(),
  }),
  z.strictObject({ type: z.literal("businessCard.save"), card: businessCardSchema }),
  relatedListColumnSelectionSchema.extend({
    type: z.literal("relatedList.columns"),
    listId: relatedListIdSchema,
  }),
  z.strictObject({
    type: z.literal("relatedList.sort"),
    listId: relatedListIdSchema,
    module: id.max(100),
    /** Null puts the list back in the order it has by itself. */
    sort: sortSchema.nullable(),
  }),
  z.strictObject({ type: z.literal("conversion.patch"), mapping: conversionMappingSchema }),
  z.strictObject({
    type: z.literal("validationRule.save"),
    /** Absent for a new rule. */
    ruleId: id.optional(),
    rule: validationRuleSchema.pick({
      field: true,
      criteria: true,
      message: true,
      executesOn: true,
      active: true,
    }),
  }),
  z.strictObject({
    type: z.literal("validationRule.activate"),
    ruleId: id,
    active: z.boolean(),
  }),
  z.strictObject({ type: z.literal("validationRule.delete"), ruleId: id }),
  z.strictObject({
    type: z.literal("layoutRule.save"),
    /** Absent for a new rule. */
    ruleId: id.optional(),
    rule: layoutRuleInputSchema,
  }),
  z.strictObject({ type: z.literal("layoutRule.activate"), ruleId: id, active: z.boolean() }),
  z.strictObject({ type: z.literal("layoutRule.delete"), ruleId: id }),
  z.strictObject({
    type: z.literal("fieldDependency.save"),
    /** Absent for a new mapping. */
    ruleId: id.optional(),
    rule: fieldDependencySchema.pick({ parent: true, child: true, values: true }),
  }),
  z.strictObject({ type: z.literal("fieldDependency.delete"), ruleId: id }),
]);
export const customizationRequestSchema = z.strictObject({
  expectedRevision: z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/),
  command: customizationCommandSchema,
});
export type CustomizationCommand = z.infer<typeof customizationCommandSchema>;
export type CustomizationRequest = z.infer<typeof customizationRequestSchema>;

export type LayoutSaveCommand = Extract<CustomizationCommand, { type: "layout.save" }>;
