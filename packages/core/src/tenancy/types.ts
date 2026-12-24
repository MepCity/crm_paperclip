import type { Database, schema } from "@crm/db";
import type { FiscalYearSettings, PersonalFormat } from "../format";

export type OrgRole = "admin" | "member";
export type OrgContext = {
  orgId: string;
  orgSlug: string;
  orgName: string;
  userId: string;
  role: OrgRole;
  /** `access_versions.version` read with the membership row (ADR 0017 §5); null if not visible. */
  accessVersion?: number | null;
  /** The production organization a sandbox was copied from (ADR 0043). Absent elsewhere. */
  sandboxOf?: string;
  /** Zone this user works in: their own, else the organization's. Absent in system contexts. */
  timeZone?: string;
  /** The organization's fiscal year. Absent while it is the calendar year, and in system contexts. */
  fiscalYear?: FiscalYearSettings;
  /** The organization's own zone, without the user's choice. Absent in system contexts. */
  orgTimeZone?: string;
  /** Formats this user chose over the organization's. Absent in system contexts. */
  format?: PersonalFormat;
};
export type Organization = typeof schema.organizations.$inferSelect;
export type Invitation = {
  id: string;
  organizationId: string;
  email: string;
  role: OrgRole;
  expiresAt: Date;
  invitedBy: string;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};
export type Member = {
  userId: string;
  /** In the order the reader chose. */
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  role: OrgRole;
  joinedAt: Date;
};
export type InvitationPreview = {
  organizationName: string;
  email: string;
  role: OrgRole;
  status: "pending" | "expired" | "revoked" | "accepted";
};
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
