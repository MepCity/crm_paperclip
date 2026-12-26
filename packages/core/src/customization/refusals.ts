import { type ErrorText, errorText, ValidationError } from "../errors";
import { FORMULA_ERRORS } from "../records/formula";

/** Why a definition or a view is refused, for the person who asked; keys of the error catalog. */
export const REFUSAL_TEXTS = {
  invalidChange: "This change is not possible.",
  fieldNameFormat: "Start with a letter and use only letters, numbers and underscores.",
  fieldNameLength: "Enter an API name with at most {max} characters.",
  fieldRenameStoredValues: "Stored records already have values under this API name.",
  fieldRenamePending:
    "Wait for the pending record automation to finish before renaming this field.",
  fieldRenameSetting: "This field is used in {settingName}.",
  fieldRenamePolicy: "This field is used in {policyName}.",
  fieldRenameTranslation:
    "Translations already use the new API name. Update the translations first.",
  fieldRenameInUse: "The field cannot be renamed while it is used by: {uses}.",
  fieldNameTaken: "This module already has, or had, a field with this name.",
  fieldNameReserved: "The product uses this API name itself. Choose another one.",
  moduleNameTaken: "Another module already has this name.",
  picklistHistoryField: "This field cannot track picklist history.",
  picklistHistoryFields: "Choose eligible fields for picklist history.",
  picklistHistoryStage: "Deal stage history is always enabled.",
  picklistHistoryLimit: "Only one picklist field can be tracked per module.",
  optionRepeated: "Each option needs its own value.",
  globalSetMissing: "This global set no longer exists.",
  globalSetField: "This field cannot take its values from a global set.",
  globalSetOwnsValues: "The values of this field are changed in its global set.",
  globalSetName: "Give every global set its own name.",
  globalSetEmpty: "Add at least one value to the global set.",
  globalSetValues: "Give every value of the global set its own name.",
  globalSetLimit: "There can be at most {max} global sets.",
  globalSetValueLimit: "A global set can have at most {max} values.",
  globalSetUnusedLimit: "A global set can keep at most {max} unused values.",
  globalSetFieldLimit: "At most {max} fields can use one global set.",
  globalSetInUse: "The global set is used by: {uses}. Give these fields other values first.",
  globalSetTeam:
    "A team module that you do not administer uses this. Ask an administrator of the organization.",
  globalSetReady: "A ready-made global set cannot be deleted.",
  globalSetReplacement: 'Choose another value of the set to take the place of "{option}".',
  valueInUse: 'The value "{option}" is used by: {uses}. Change it there first.',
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
  lookupTeamModule: "Modules of the organization cannot look up records of a team module.",
  startingField: "Fields of this type can be added after the module is created.",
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
  healthUnsupported: "Fields of this type cannot be marked as health data.",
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
  usedByLocking: "Used by a rule of the record locking configuration.",
  usedByTerritories: "Used by the rules of these territories: {territories}.",
  layoutRulePrimary: "A layout rule cannot depend on this field.",
  layoutRulePrimaryUnused: "Every condition has to use the field the rule depends on.",
  layoutRuleActions: "Choose what every condition shows or requires.",
  layoutRuleHides: 'The layout rule "{rule}" cannot hide the required field "{field}".',
  layoutRuleRequires: 'The layout rule "{rule}" cannot require the field "{field}".',
  usedByDependency: 'Used by the dependency of "{child}" on "{parent}".',
  dependencyField: "These two fields cannot depend on each other.",
  dependencyTaken: 'The field "{child}" already depends on another field.',
  dependencyLoop: "The fields would depend on each other in a circle.",
  dependencyValue: "A mapped value is no longer an option of its field.",
  stagesOwnPage: "Stages are changed in the settings of pipelines.",
  usedByPipeline: 'The stage "{stage}" is used by the pipeline "{pipeline}".',
  stageName: "Give every stage its own name.",
  stageProbability: "Enter a whole number between 0 and 100 for every stage.",
  stageForecast: "Choose a forecast category that fits the record category.",
  stageKinds: "Keep at least one open and one won stage.",
  stageInDeals: 'Deals of this pipeline are still in the stage "{stage}".',
  stageInBlueprint: 'The stage "{stage}" is used by the blueprint "{blueprint}".',
  pipelineName: "Give every pipeline its own name.",
  pipelineStages: "Choose at least one open stage for the pipeline.",
  pipelineMissing: "This pipeline no longer exists.",
  pipelineDefault: "One pipeline has to be the default one.",
  pipelineLast: "The last pipeline cannot be deleted.",
  pipelineTransfer: "Choose a stage of the other pipeline for every stage that has deals.",
  ruleMissing: "This rule no longer exists.",
  ruleField: "Rules cannot use this field.",
  ruleConditions: "Complete the conditions of the rule.",
  ruleConditionLimit: "A rule can have at most {max} conditions.",
  ruleLimit: "A module can have at most {max} of these rules.",
  ruleMasked: "{field} is masked, so no rule can decide by it.",
  mappingMasked:
    "The lead field chosen for {field} is masked. Mask {field} for the same profiles first.",
  fieldInUse: "The field is used by: {uses}. Remove it there first.",
  usedElsewhere: "The field is still used elsewhere.",
  mappingMisfit: "The lead field chosen for {field} does not fit.",
  viewNameMissing: "Enter a custom view name.",
  viewNameTooLong: "The view name is too long.",
  sectionNameTaken: "This section already exists. Use section.",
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

/** Something else names the field or its value. What is in a closed team module has no name. */
export function usedRefusal(
  field: string,
  key: "fieldInUse" | "fieldRenameInUse" | "valueInUse",
  uses: readonly { kind: string; name: string; module?: string }[],
  values: Record<string, string> = {},
): ValidationError {
  const named = uses.filter(({ kind }) => kind !== "teamModule");
  if (!named.length) return refusal(field, "Used by a team module.", "globalSetTeam");
  const titles = new Set(named.map(({ name, module }) => name || (module ?? "")));
  return refusal(
    field,
    `Used by ${named.map(({ kind, name, module }) => `${kind} "${name || module}"`).join(", ")}.`,
    key,
    { ...values, uses: [...titles].join(", ") },
  );
}

const attributedFields = new WeakMap<ValidationError, string>();

/** Keep existing validation responses while allowing a batch to identify the failed field. */
export function atField<T>(id: string, validate: () => T): T {
  try {
    return validate();
  } catch (error) {
    if (error instanceof ValidationError && !attributedFields.has(error))
      attributedFields.set(error, id);
    throw error;
  }
}

export const errorField = (error: ValidationError) => attributedFields.get(error);

/** A field-level refusal whose standalone command keeps its existing error key. */
export function refusalAt(id: string, ...reason: Parameters<typeof refusal>): ValidationError {
  const error = refusal(...reason);
  if (id) attributedFields.set(error, id);
  return error;
}
