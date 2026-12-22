import {
  type FormatOptions,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatNumericDate,
  formatNumericDateTime,
} from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";

/** A field value as plain text, the way lists and details show it; null when there is none. */
export function fieldValueText(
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
