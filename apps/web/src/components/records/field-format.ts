import { type FormatOptions, formatRecordAuditDateTime } from "@crm/core/format";
import { isMaskText } from "@crm/core/masking/model";
import {
  type FieldDefinition,
  type FieldValue,
  isFileField,
  isMultiLookup,
  type ModuleRecordReference,
} from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import type { ModuleKey } from "@/components/ui/later-module";
import { moduleRecordPath } from "@/lib/crm-paths";
import { valueText } from "@/lib/records/value-text";
import { resolveModuleLaterKey, resolveModuleScreenByApiName } from "@/modules/registry";

export const EMPTY_FIELD_DISPLAY = "—";

export type FieldFormattedLink = {
  href?: string;
  text: string;
  laterModule?: ModuleKey;
};

export type FieldFormattedValue =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "link"; link: FieldFormattedLink }
  | { kind: "multiline"; text: string }
  | { kind: "audit"; name: string; timestamp: string };

export function isFieldValueEmpty(field: FieldDefinition, value: FieldValue): boolean {
  if (value === null || value === "") return true;
  if (field.dataType === "boolean" && value === false) return true;
  if (field.dataType === "picklist" && typeof value === "string" && value === "") return true;
  if (field.dataType === "multiselectpicklist" || isMultiLookup(field) || isFileField(field)) {
    if (!Array.isArray(value) || value.length === 0) return true;
    return false;
  }
  if (field.dataType === "lookup") {
    if (typeof value !== "object" || value === null || !("id" in value)) return true;
    if (typeof value.name !== "string" || value.name.trim() === "") return true;
    return false;
  }
  return false;
}

export function formatFieldValue(
  field: FieldDefinition,
  value: FieldValue,
  ownerNames: Readonly<Record<string, string>>,
  format: FormatOptions,
  options?: {
    href?: string;
    auditTimestamp?: string | null;
    multiline?: boolean;
    /** Detail rows link website values; list cells keep them as plain text. */
    linkWebsite?: boolean;
    /** ISO 4217 code; when omitted, currency values use plain number formatting. */
    currencyCode?: string;
    orgSlug?: string;
    /** Activities list cells: zero-padded `dd.mm.yyyy` dates and 12-hour times. */
    numericDates?: boolean;
    /** A datetime shows only its day, the same one in every zone (all-day events). */
    dateOnly?: boolean;
  },
): FieldFormattedValue {
  if (value === null || value === "") return { kind: "empty" };
  // Nobody can be written to or called at a mask.
  if (field.masked && isMaskText(value)) return { kind: "text", text: value };

  if (field.dataType === "lookup") {
    if (isFieldValueEmpty(field, value)) return { kind: "empty" };
    const ref = value as ModuleRecordReference;
    const name = ref.name?.trim() ?? "";
    // A record the viewer cannot see: neutral text, never a link.
    if (isRestrictedId(ref.id))
      return { kind: "text", text: format.locale.startsWith("tr") ? "Erişim yok" : name };
    const targetModule = ref.module || field.lookup?.module || "";
    const registered = resolveModuleScreenByApiName(targetModule);
    if (registered) {
      const href =
        options?.href ??
        (options?.orgSlug
          ? moduleRecordPath(options.orgSlug, registered.tab, ref.id)
          : `/tab/${encodeURIComponent(registered.tab)}/${encodeURIComponent(ref.id)}`);
      return { kind: "link", link: { href, text: name } };
    }
    const laterModule = resolveModuleLaterKey(targetModule);
    return { kind: "link", link: { href: "#", text: name, laterModule } };
  }

  if (isAuditField(field) && typeof value === "string") {
    const name = ownerNames[value] ?? value;
    const timestamp =
      options?.auditTimestamp === null || options?.auditTimestamp === undefined
        ? ""
        : formatRecordAuditDateTime(options.auditTimestamp, format);
    return { kind: "audit", name, timestamp };
  }

  if (options?.href) {
    const text = valueText(field, value, ownerNames, format, options);
    if (text === null) return { kind: "empty" };
    return { kind: "link", link: { href: options.href, text } };
  }

  if (field.dataType === "email" && typeof value === "string") {
    const mail = mailHref(value);
    if (mail) return { kind: "link", link: { href: mail, text: value } };
  }

  if (options?.linkWebsite && field.dataType === "website" && typeof value === "string") {
    const href = websiteHref(value);
    if (href) return { kind: "link", link: { href, text: value } };
  }

  const text = valueText(field, value, ownerNames, format, options);
  if (text === null) return { kind: "empty" };
  if (options?.multiline || field.dataType === "textarea") {
    return { kind: "multiline", text };
  }
  return { kind: "text", text };
}

export function isAuditField(field: FieldDefinition): boolean {
  return field.apiName === "Created_By" || field.apiName === "Modified_By";
}

function mailHref(value: string): string | null {
  if (!/^[^\s<>"]+$/.test(value)) return null;
  return `mailto:${value}`;
}

function websiteHref(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^(?:https?|ftp):\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
