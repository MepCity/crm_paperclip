import type { MailSignature } from "@crm/core";
import type { MailFont } from "@crm/core/mail/mail-font";

export const configurationTabs = [
  { id: "email-compose-settings" },
  { id: "email-settings" },
  { id: "email-sharing" },
  { id: "organization-emails" },
  { id: "custom-email-fields-preference" },
] as const;

export type EmailConfigurationTab = (typeof configurationTabs)[number]["id"];
export type EmailSettingsArea =
  | "email-configuration"
  | "email-parser"
  | "bcc-dropbox"
  | "unsubscribe-link";

export interface EmailSettingsData {
  /** Addresses of the viewer's own connected mail accounts. */
  accounts: readonly string[];
  signatures: readonly MailSignature[];
  font: MailFont;
  users: readonly { id: string; name: string; role: string; profile: string }[];
  /** Empty for somebody who may not see the profiles. */
  profiles?: readonly { id: string; name: string }[];
}

export const personalEmailSettingsPath = (orgSlug: string) =>
  `/crm/${encodeURIComponent(orgSlug)}/settings/email-configuration/email-settings`;

export const googleConnectionResults = [
  "connected",
  "invalid",
  "denied",
  "unavailable",
  "missing_send",
  "missing_read",
  "missing_both",
  "missing_refresh",
  "failed",
] as const;

export type PersonalMailboxSettings = {
  /** Whom the organization may write to now. */
  sending?: "closed" | "test" | "open";
  available: boolean;
  mailbox: {
    id: string;
    address: string;
    status: "connected" | "error";
    receiveEnabled?: boolean;
  } | null;
  result?: (typeof googleConnectionResults)[number];
};
