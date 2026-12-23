import { type ErrorText, errorText, ValidationError } from "../errors";
import { FORMULA_ERRORS } from "../records/formula";

/** Why a definition or a view is refused, for the person who asked; keys of the error catalog. */
export const REFUSAL_TEXTS = {
  invalidChange: "This change is not possible.",
  fieldNameTaken: "This module already has, or had, a field with this name.",
  moduleNameTaken: "Another module already has this name.",
  optionRepeated: "Each option needs its own value.",
  optionsMissing: "Add at least one option.",
  radioLimit: "A radio field can have at most {max} options.",
  ...FORMULA_ERRORS,
  rollupModule: "This module cannot have rollup summaries.",
  rollupLimit: "A module can have at most {max} rollup summaries.",
  rollupMisfit: 'The rollup summary "{field}" does not fit the related module.',
  rollupCriteria: 'Complete the conditions of the rollup summary "{field}".',
  usedByRollup: 'Used by the rollup summary "{field}" of {module}.',
  usedByFormula: 'Used by the formula of "{field}".',
  lookupTarget: "Choose the module the lookup points to.",
  multiLookupLimit: "A module can have at most {max} multi-select lookups.",
  multiLookupSelf: "Only one multi-select lookup can point to its own module.",
  subformModule: "This module cannot have subforms.",
  subformLimit: "A module can have at most {max} subforms.",
  subformColumns: "Add between 1 and {max} fields to the subform.",
  subformColumnTaken:
    "Each field of the subform needs its own name, also different from the removed ones.",
  subformColumn: 'Complete the field "{field}" of the subform.',
  subformColumnType: 'The type of the field "{field}" of the subform cannot be changed.',
  subformType: "The type of a subform cannot be changed.",
  subformRows: "Add between 1 and {max} rows, and choose a value for each of them.",
  subformChoice: "Choose fields of the subform.",
  imageFieldLimit: "A module can have at most {max} image fields.",
  fileFieldLimit: "A module can have at most {max} file fields.",
  uploadLimit: "Enter a number of files between 1 and {max}.",
  uniqueUnsupported: "Fields of this type cannot be made unique.",
  defaultMisfit: "The default value does not fit the field.",
  requiredUnplaced: "A required field has to be in a section of the layout.",
  fieldProtected: "This setting of a built-in field cannot be changed.",
  storedTooLong: "Records already hold longer values than this limit.",
  storedRepeated: "Several records hold the same value, so the field cannot be made unique.",
  optionInUse: 'Records still use the option "{option}".',
  usedByViews: "Used by these views: {views}.",
  usedByValidationRule: 'Used by the validation rule of "{field}".',
  usedByLayoutRule: 'Used by the layout rule "{rule}".',
  layoutRulePrimary: "A layout rule cannot depend on this field.",
  layoutRulePrimaryUnused: "Every condition has to use the field the rule depends on.",
  layoutRuleActions: "Choose what every condition shows or requires.",
  layoutRuleHides: 'The layout rule "{rule}" cannot hide the required field "{field}".',
  layoutRuleRequires: 'The layout rule "{rule}" cannot require the field "{field}".',
  ruleMissing: "This rule no longer exists.",
  ruleField: "Rules cannot use this field.",
  ruleConditions: "Complete the conditions of the rule.",
  ruleConditionLimit: "A rule can have at most {max} conditions.",
  ruleLimit: "A module can have at most {max} of these rules.",
  usedElsewhere: "The field is still used elsewhere.",
  mappingMisfit: "The lead field chosen for {field} does not fit.",
  viewNameMissing: "Enter a custom view name.",
  viewNameTooLong: "The view name is too long.",
  viewNameTaken: "A view with this name already exists.",
  viewColumnsMissing: "Select at least one column.",
  viewColumnsUnknown: "A chosen column no longer exists or is hidden from you.",
  viewColumnsRepeated: "Choose each column once.",
  viewCriteriaLimit: "A view can have at most {max} conditions.",
  viewSortUnknown: "The view cannot be sorted by this field.",
  viewSharingMissing: "Choose at least one user or role.",
  viewSharingUnknown: "Share the view only with users and roles of this organization.",
} as const;
export type RefusalKey = keyof typeof REFUSAL_TEXTS;

export function refusalText(key: RefusalKey, values?: Record<string, string>): ErrorText {
  const text = REFUSAL_TEXTS[key].replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? "");
  return errorText(key, text, values);
}

/** The message is for the person; the field error keeps the precise reason for API callers. */
export function refusal(
  field: string,
  reason: string,
  key: RefusalKey,
  values?: Record<string, string>,
): ValidationError {
  return new ValidationError(
    { [field]: [errorText(key, reason, values)] },
    refusalText(key, values),
  );
}
