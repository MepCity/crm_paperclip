import type { FieldDefinition, FilterPeriod, RecordId } from "./contract";

/** What the latest e-mail between a record and the people whose mail the viewer may see is. */
export const LATEST_EMAIL_STATUSES = ["sent", "received", "replied"] as const;
export type LatestEmailStatus = (typeof LATEST_EMAIL_STATUSES)[number];
export interface LatestEmailFilter {
  status: LatestEmailStatus;
  period: FilterPeriod;
}

/** `not_in`: in none of the cadences now; the other three name an enrollment the record has. */
export const CADENCE_STANDINGS = ["in_progress", "completed", "left", "not_in"] as const;
export type CadenceStanding = (typeof CADENCE_STANDINGS)[number];
export interface CadenceFilter {
  standing: CadenceStanding;
  /** Any cadence when omitted. */
  cadenceIds?: readonly string[];
}
export const MAX_FILTER_CADENCES = 25;

/** One e-mail sent from this application, on one record it belongs to. */
export interface SentEmail {
  recordId: RecordId;
  fields: Readonly<Record<string, string | null>>;
}

/**
 * Conditions on what is kept outside the record store. Whoever answers them returns only what the
 * viewer of the list may see; a service without them refuses such a filter.
 */
export interface OutsideRecordFilters {
  latestEmail(module: string, filter: LatestEmailFilter): Promise<ReadonlySet<RecordId>>;
  cadences(
    module: string,
    standing: Exclude<CadenceStanding, "not_in">,
    cadenceIds?: readonly string[],
  ): Promise<ReadonlySet<RecordId>>;
  /** The records with an e-mail. */
  emailed(module: string): Promise<ReadonlySet<RecordId>>;
  /** Their e-mails, with the named ones of `emailFilterFields`. */
  sentEmails(module: string, fields: readonly string[]): Promise<readonly SentEmail[]>;
}

/** Modules whose records have an Emails card. */
export const EMAIL_FILTER_MODULES: readonly string[] = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Quotes",
  "Invoices",
];
/** Modules whose records a cadence can hold. */
export const CADENCE_FILTER_MODULES: readonly string[] = ["Leads", "Contacts", "Accounts", "Deals"];

const field = (
  apiName: string,
  label: string,
  dataType: FieldDefinition["dataType"],
): FieldDefinition => ({
  apiName,
  label,
  dataType,
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: false, edit: false, quickCreate: false, create: false },
});
/** What a condition on the e-mails of a record can ask. */
export const emailFilterFields: readonly FieldDefinition[] = [
  field("Sent_By", "Sent By", "ownerlookup"),
  field("Sent_Time", "Sent Time", "datetime"),
  field("Subject", "Subject", "text"),
  field("Sent_To", "Sent To", "text"),
];
