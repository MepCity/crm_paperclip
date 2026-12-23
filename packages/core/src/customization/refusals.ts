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
