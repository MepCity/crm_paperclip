import {
  type FormatOptions,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatNumericDate,
  formatNumericDateTime,
  formatRecordAuditDateTime,
} from "@crm/core/format";
import type { FieldDefinition, FieldValue, ModuleRecordReference } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import type { ModuleKey } from "@/components/ui/later-module";
import { moduleRecordPath } from "@/lib/crm-paths";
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
  if (field.dataType === "multiselectpicklist") {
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
    /** With `numericDates`, datetime cells show only the date (all-day events). */
    dateOnly?: boolean;
  },
): FieldFormattedValue {
  if (value === null || value === "") return { kind: "empty" };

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

function valueText(
  field: FieldDefinition,
  value: FieldValue,
  ownerNames: Readonly<Record<string, string>>,
  format: FormatOptions,
  options?: {
    currencyCode?: string;
    numericDates?: boolean;
    dateOnly?: boolean;
  },
): string | null {
  if (value === null || value === "") return null;

  if (field.dataType === "ownerlookup" && typeof value === "string") {
    return ownerNames[value] ?? value;
  }

  if (field.dataType === "date" && typeof value === "string") {
    return options?.numericDates ? formatNumericDate(value, format) : formatDate(value, format);
  }

  if (field.dataType === "datetime" && typeof value === "string") {
    if (options?.numericDates) {
      return options.dateOnly
        ? formatNumericDate(value, format)
        : formatNumericDateTime(value, format);
    }
    return formatDateTime(value, format);
  }

  if (field.dataType === "picklist" && typeof value === "string") {
    const option = field.picklist?.find((candidate) => candidate.storedValue === value);
    return option?.displayValue ?? value;
  }

  if (field.dataType === "multiselectpicklist" && Array.isArray(value)) {
    if (value.length === 0) return null;
    return value
      .map((item) => {
        const option = field.picklist?.find((candidate) => candidate.storedValue === item);
        return option?.displayValue ?? String(item);
      })
      .join(", ");
  }

  if (field.dataType === "currency" && typeof value === "number") {
    if (options?.currencyCode) {
      return formatCurrency(value, options.currencyCode, format);
    }
    return formatNumber(value, format);
  }

  if (typeof value === "string") return value;
  // Text-only surfaces (boards, search results); lists and detail draw a checkbox instead.
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string"
  ) {
    return "name" in value && typeof value.name === "string" && value.name ? value.name : value.id;
  }
  return null;
}

function mailHref(value: string): string | null {
  if (!/^[^\s<>"]+$/.test(value)) return null;
  return `mailto:${value}`;
}

function websiteHref(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
