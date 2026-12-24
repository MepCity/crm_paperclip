import type { ProcessCondition } from "../approvals/types";
import type { FieldValue, PicklistOption } from "../records/contract";
import type { FieldDependency } from "../records/field-dependencies";

export const WEBFORM_MODULES = ["Leads", "Contacts", "Cases"] as const;
export type WebformModule = (typeof WEBFORM_MODULES)[number];

export const WEBFORM_STATUSES = ["draft", "active", "inactive"] as const;
export type WebformStatus = (typeof WEBFORM_STATUSES)[number];

export const WEBFORM_VERSION_STATES = ["draft", "published", "superseded", "variant"] as const;
export type WebformVersionState = (typeof WEBFORM_VERSION_STATES)[number];

export interface WebformField {
  fieldApiName: string;
  label: string;
  required: boolean;
  hidden: boolean;
  defaultValue?: unknown;
  helpText?: string;
}

export const WEBFORM_FONTS = ["system", "sans", "serif", "mono"] as const;
/** How the public page looks; what is not set stays as it always was. Colours are `#rrggbb`. */
export interface WebformStyle {
  font?: (typeof WEBFORM_FONTS)[number];
  background?: string;
  button?: string;
}

export interface WebformSettings {
  layout?: string;
  buttonLabel: string;
  ownerKind: "user" | "assignment_rule";
  ownerRef: string;
  notifyOwner: boolean;
  acknowledgement: { kind: "message"; text: string } | { kind: "redirect"; url: string };
  challenge: boolean;
  restrictLocations: boolean;
  captureAttribution: boolean;
  approval: "none" | "all";
  doubleOptIn: boolean;
  style?: WebformStyle;
}

export interface WebformLocation {
  organizationId: string;
  formId: string;
  origin: string;
  label: string;
  createdAt: string;
}

export interface WebformVersion {
  id: string;
  organizationId: string;
  formId: string;
  number: number;
  state: WebformVersionState;
  fields: WebformField[];
  settings: WebformSettings;
  publishedAt: string | null;
  publishedBy: string | null;
  createdAt: string;
}

export interface Webform {
  id: string;
  organizationId: string;
  name: string;
  module: WebformModule;
  status: WebformStatus;
  draftVersionId: string | null;
  publishedVersionId: string | null;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface WebformDetail extends Webform {
  draftVersion: WebformVersion | null;
  publishedVersion: WebformVersion | null;
  locations: WebformLocation[];
  hasActivePublicKey: boolean;
  publicKey?: string | null;
}

export interface WebformAnalyticsOutcomeBreakdown {
  accepted: number;
  invalid: number;
  spam: number;
  duplicatePendingApproval: number;
  pendingApproval: number;
  pendingDoubleOptIn: number;
  rejectedLocation: number;
  rateLimited: number;
}

export interface WebformLocationStats {
  location: string;
  visits: number;
  submissions: number;
  accepted: number;
  conversionRate: number;
  outcomes: WebformAnalyticsOutcomeBreakdown;
}

export interface WebformDailyStatsPoint {
  day: string;
  visits: number;
  submissions: number;
  accepted: number;
  outcomes: WebformAnalyticsOutcomeBreakdown;
}

export interface WebformAnalyticsSummary {
  formId: string;
  formName: string;
  totalVisits: number;
  totalSubmissions: number;
  totalAccepted: number;
  overallConversionRate: number;
  outcomes: WebformAnalyticsOutcomeBreakdown;
  byLocation: WebformLocationStats[];
  daily: WebformDailyStatsPoint[];
}

export interface WebformAnalyticsFilter {
  startDate?: string;
  endDate?: string;
  location?: string;
}

export interface WebformRecordUsageItem {
  id: string;
  formId: string;
  formName: string;
  location: string;
  outcome: string;
  createdAt: string;
}

export interface WebformAutoResponseRule {
  id: string;
  organizationId: string;
  module: WebformModule;
  name: string;
  criteria: ProcessCondition;
  templateId: string | null;
  position: number;
  active: boolean;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface EligibleField {
  apiName: string;
  label: string;
  dataType: string;
  required: boolean;
  readOnly?: boolean;
  picklistOptions?: readonly PicklistOption[];
  /** Of the options: the global set they come from and whether they go by name. */
  globalSet?: string;
  alphabetical?: true;
  /** What a new record starts with. */
  defaultValue?: FieldValue;
  /** The field whose value decides which of the options are offered. */
  dependsOn?: Pick<FieldDependency, "parent" | "values" | "ordered">;
}
