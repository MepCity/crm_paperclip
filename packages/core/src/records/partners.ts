import type { FieldValue, RecordInput } from "./contract";
import { isJsonObject } from "./json";

/** Partner companies, their people and the deals they register (ADR 0047). Client-safe. */
export const PARTNER_COMPANIES = "Partner_Companies";
export const PARTNER_CONTACTS = "Partner_Contacts";
export const DEAL_REGISTRATIONS = "Deal_Registrations";
export const PARTNER_MODULES = [PARTNER_COMPANIES, PARTNER_CONTACTS, DEAL_REGISTRATIONS] as const;

/** The fields that link a record to a partner; every module a partner can see has both. */
export const PARTNER_FIELD = "Partner_Company";
export const PARTNER_CONTACT_FIELD = "Partner_Contact";
/** What a record that no partner brought in has in them. */
export const NO_PARTNER = { [PARTNER_FIELD]: null, [PARTNER_CONTACT_FIELD]: null };
/** Modules of the CRM whose records can be linked to a partner. */
export const PARTNER_LINKED_MODULES = ["Leads", "Accounts", "Deals"] as const;

export const PARTNER_STATUSES = [
  "Not Contacted",
  "Contacted",
  "Engaged",
  "Under Evaluation",
  "Contract Negotiation",
  "Qualified",
  "Not Qualified",
] as const;

export const CUSTOMER_TYPES = ["New Customer", "Existing Customer"] as const;
export const REGISTRATION_STATUSES = ["Under Review", "Approved", "Rejected"] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];
export const REJECT_REASONS = [
  "Already registered",
  "Already our customer",
  "Not enough information",
  "Outside your area",
  "Not a fit",
  "Other",
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

/** What a reviewer decided; `seen` is the last change they had looked at. */
export type RegistrationVerdict = { seen: string; comment: string } & (
  | { reason: RejectReason }
  | { account: { id: string } | { create: RecordInput }; deal: RecordInput }
);

/** Written by the decision of a reviewer alone, never by a form, a file or a rule. */
export const REGISTRATION_DECISION_FIELDS = [
  "Status",
  "Reject_Reason",
  "Review_Comment",
  "Reviewed_By",
  "Reviewed_Time",
  "Registered_Account",
  "Registered_Deal",
] as const;

/** The id a lookup holds, when it names a record of `module`. */
export function linkedId(value: FieldValue | undefined, module: string): string | null {
  return isJsonObject(value) && value.module === module && typeof value.id === "string" && value.id
    ? value.id
    : null;
}
