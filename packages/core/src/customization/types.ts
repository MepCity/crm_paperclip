import type {
  Criteria,
  FieldDataType,
  FieldDefinition,
  ListView,
  RelatedListColumns,
  RelatedListSorts,
} from "../records/contract";
import type { RuleOccasion } from "../records/validation-rules";

export type CustomizationRevision = number;
export type FieldProperties = Pick<
  FieldDefinition,
  | "label"
  | "required"
  | "readOnly"
  | "maxLength"
  | "picklist"
  | "historyTracking"
  | "views"
  | "unique"
  | "defaultValue"
  | "tooltip"
  | "health"
  | "decimalPlaces"
  | "autoNumber"
  | "radio"
  | "formula"
  | "rollup"
  | "relatedLabel"
  | "subform"
  | "upload"
> & {
  /** Null for a field with a list of its own, which a built-in field on a set can be given. */
  globalSet?: string | null;
};

export type ConversionTarget = "Accounts" | "Contacts" | "Deals";
/**
 * Changes to the built-in lead conversion mapping, as target field to lead field. Null leaves a
 * target field out that the built-in mapping fills.
 */
export type ConversionMapping = Readonly<
  Partial<Record<ConversionTarget, Readonly<Record<string, string | null>>>>
>;
export type FieldProperty = keyof FieldProperties;

/** IDs are stable identities. A custom field’s API name may change in a coordinated rename. */
export interface CustomizationField extends FieldDefinition {
  id: string;
  lifecycle: "active" | "retired";
}

export interface BaselineField extends CustomizationField {
  customizable: readonly FieldProperty[];
  /** Domain-owned values may satisfy required fields without an editable control. */
  serverValue: boolean;
  systemRequired: boolean;
}

export interface LayoutDefinition {
  id: string;
  label: string;
  isDefault: boolean;
  sections: readonly {
    id: string;
    label: string;
    columnCount: number;
    /** Array position is the ordering contract. Entries are stable field IDs. */
    columns: readonly (readonly string[])[];
    /** Ordered membership, including fields without column placement. */
    fields: readonly string[];
  }[];
}

/** View references use stable field IDs, except declared external criteria names. */
export interface SavedViewDefinition extends ListView {}

export interface ModuleBaseline {
  apiName: string;
  version: string;
  singularLabel: string;
  pluralLabel: string;
  fields: readonly BaselineField[];
  layouts: readonly LayoutDefinition[];
  views: readonly SavedViewDefinition[];
  /** API names allowed only in saved-view criteria, outside the field catalog. */
  externalCriteriaFields: readonly string[];
  reservedApiNames: readonly string[];
  /**
   * Fields that came after organizations could name fields of their own. All of them stay out of a
   * module in which the organization uses one of their names already.
   */
  yieldingFields?: readonly string[];
  /** Explicit engine support, not permission to expose an editing UI. */
  customFieldTypes: readonly FieldDataType[];
  supportedColumnCounts: readonly number[];
  capabilities: Readonly<Record<string, boolean>>;
  engineCapabilities: Readonly<Record<string, boolean>>;
}

/** Who last wrote a rule, set by the server. */
export interface RuleStamp {
  createdBy: string;
  createdTime: string;
  modifiedBy: string;
  modifiedTime: string;
}

/** A condition that refuses a record. Fields are stable field IDs. */
export interface ValidationRuleDefinition extends RuleStamp {
  id: string;
  /** Field that carries the message. */
  field: string;
  criteria: Criteria;
  message: string;
  executesOn: RuleOccasion;
  active: boolean;
}

export interface LayoutRuleConditionDefinition {
  criteria: Criteria;
  showFields: readonly string[];
  /** Section ids of the module's layout. */
  showSections: readonly string[];
  requireFields: readonly string[];
}

/** Shows fields and sections, or requires fields, by the value of one field. Stable field IDs. */
export interface LayoutRuleDefinition extends RuleStamp {
  id: string;
  name: string;
  description: string;
  primaryField: string;
  conditions: readonly LayoutRuleConditionDefinition[];
  active: boolean;
}

/** Child options by parent value. Stable field IDs; values are stored values. */
export interface FieldDependencyDefinition extends RuleStamp {
  id: string;
  parent: string;
  child: string;
  values: Readonly<Record<string, readonly string[]>>;
}

/** One way deals go. The stored value is its first name and stays when it is renamed. */
export interface PipelineDefinition extends RuleStamp {
  id: string;
  name: string;
  storedValue: string;
  isDefault: boolean;
  /** Stored stage values in the order of this pipeline. */
  stages: readonly string[];
}

/** The summary card of the record page, for one layout. Entries are stable field IDs, in order. */
export interface BusinessCardDefinition {
  layoutId: string;
  shown: boolean;
  fields: readonly string[];
}

export interface CustomizationSnapshot {
  moduleProperties?: { singularLabel?: string; pluralLabel?: string };
  baselineVersion: string;
  revision: CustomizationRevision;
  fields: readonly CustomizationField[];
  fieldPatches: Readonly<Record<string, Partial<FieldProperties>>>;
  /** Omitted means inherit the baseline; supplied arrays replace placement. */
  layouts?: readonly LayoutDefinition[];
  views?: readonly SavedViewDefinition[];
  /** Omitted until somebody customizes the card. */
  businessCard?: BusinessCardDefinition;
  relatedListColumns?: RelatedListColumns;
  relatedListSorts?: RelatedListSorts;
  /** Leads only. */
  conversionMapping?: ConversionMapping;
  validationRules?: readonly ValidationRuleDefinition[];
  layoutRules?: readonly LayoutRuleDefinition[];
  fieldDependencies?: readonly FieldDependencyDefinition[];
  /** Deals only; empty until the first pipeline is made. */
  pipelines?: readonly PipelineDefinition[];
}

/** By field id: the new stored value by the old one. */
export type ReplacedValues = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface CustomizationPatch {
  businessCard?: BusinessCardDefinition;
  relatedListColumns?: RelatedListColumns;
  /** Replaces all of them, so that an order can also be taken away. */
  relatedListSorts?: RelatedListSorts;
  conversionMapping?: ConversionMapping;
  moduleProperties?: { singularLabel?: string; pluralLabel?: string };
  retireFields?: readonly string[];
  /** Auto number fields whose existing records are numbered again; not kept in the snapshot. */
  renumber?: { fieldIds: readonly string[]; timeZone: string };
  restoreFields?: readonly string[];
  /** By field id, the option that takes the place of a removed one in the records; not kept. */
  replaceValues?: ReplacedValues;
  addFields?: readonly CustomizationField[];
  fieldPatches?: Readonly<Record<string, Partial<FieldProperties>>>;
  layouts?: readonly LayoutDefinition[];
  views?: readonly SavedViewDefinition[];
  /** Replaces the whole list, like layouts. */
  validationRules?: readonly ValidationRuleDefinition[];
  layoutRules?: readonly LayoutRuleDefinition[];
  fieldDependencies?: readonly FieldDependencyDefinition[];
  /** Deals only; empty until the first pipeline is made. */
  pipelines?: readonly PipelineDefinition[];
}

export interface EffectiveModuleDefinition {
  /** Whether placement inherits the baseline, for legacy transport projection. */
  inheritsBaselineLayouts: boolean;
  /** The organization moved fields of the module, so the forms follow the layout. */
  arrangesLayout: boolean;
  apiName: string;
  singularLabel: string;
  pluralLabel: string;
  baselineVersion: string;
  revision: CustomizationRevision;
  fields: readonly CustomizationField[];
  layouts: readonly LayoutDefinition[];
  views: readonly SavedViewDefinition[];
  /** API names allowed only in saved-view criteria, outside the field catalog. */
  externalCriteriaFields: readonly string[];
  conversionMapping?: ConversionMapping;
  /** Absent while the card is the built-in one; without fields that were deleted since. */
  businessCard?: BusinessCardDefinition;
  relatedListColumns?: RelatedListColumns;
  relatedListSorts?: RelatedListSorts;
  /** Inactive rules included; empty without any. */
  validationRules: readonly ValidationRuleDefinition[];
  layoutRules: readonly LayoutRuleDefinition[];
  fieldDependencies: readonly FieldDependencyDefinition[];
  pipelines: readonly PipelineDefinition[];
  /** Engine intersection only. The authorization service must narrow this further. */
  capabilities: Readonly<Record<string, boolean>>;
}

/** Internal metadata port; callers check the authorization and coordinate it with the records. */
export interface CustomizationPort {
  readEffective(orgId: string, module: string): Promise<EffectiveModuleDefinition>;
  applyPatch(
    orgId: string,
    module: string,
    expectedRevision: CustomizationRevision,
    patch: CustomizationPatch,
  ): Promise<EffectiveModuleDefinition>;
}

/** Metadata-only audit. Stored atomically with the corresponding snapshot. */
export interface CustomizationAuditEntry {
  actorId: string;
  operation: string;
  targetIds: readonly string[];
  timestamp: string;
  revision: number;
}
