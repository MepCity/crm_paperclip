import {
  type FormatOptions,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatNumberInput,
  formatNumericDate,
  formatNumericDateTime,
} from "@crm/core/format";
import { isMaskText } from "@crm/core/masking/model";
import {
  commentsText,
  type FieldDefinition,
  type FieldValue,
  fileNames,
  type HistoryChange,
  isCommentList,
  isFileField,
  isMultiLookup,
  isSubform,
  linkedRefs,
  subformRows,
} from "@crm/core/records";
import { parseDates } from "@crm/core/records/booking";
import { historyDurationDigits } from "@crm/core/records/picklist-history";
import { isRestrictedId } from "@crm/core/records/restricted";
import { translator } from "@/i18n/catalogs";
import { amountCurrencyCode } from "./record-format";

export interface ValueTextOptions {
  currencyCode?: string;
  /** Activities list cells use zero-padded dates and 12-hour times. */
  numericDates?: boolean;
  /** All-day values keep their stored day; a reader's day uses their time zone. */
  dateOnly?: boolean | "reader";
  /** File exports and email templates keep the original decimal text. */
  groupFormulaDecimals?: boolean;
}

/** The text of a value as lists and reports show it; null when it is empty. */
export function valueText(
  field: FieldDefinition,
  value: FieldValue,
  ownerNames: Readonly<Record<string, string>>,
  format: FormatOptions,
  options?: ValueTextOptions,
): string | null {
  if (value === null || value === "") return null;
  if (field.masked && isMaskText(value)) return value;
  if (isCommentList(field)) return commentsText(value);

  if (field.dataType === "ownerlookup" && typeof value === "string") {
    return ownerNames[value] ?? value;
  }
  // Several members, such as those who provide a service.
  if (field.dataType === "ownerlookup" && Array.isArray(value))
    return value.map((id) => ownerNames[String(id)] ?? String(id)).join(", ") || null;

  // The days a service is offered on, kept as one text.
  if (field.apiName === "Available_Dates" && typeof value === "string")
    return parseDates(value)
      .map((day) =>
        options?.numericDates ? formatNumericDate(day, format) : formatDate(day, format),
      )
      .join(", ");

  if (field.dataType === "date" && typeof value === "string") {
    return options?.numericDates ? formatNumericDate(value, format) : formatDate(value, format);
  }

  if (field.dataType === "datetime" && typeof value === "string") {
    if (options?.dateOnly) {
      const day = options.dateOnly === "reader" ? value : value.slice(0, 10);
      return options.numericDates ? formatNumericDate(day, format) : formatDate(day, format);
    }
    if (options?.numericDates) return formatNumericDateTime(value, format);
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

  if (isMultiLookup(field)) {
    const names = linkedRefs(value).map((ref) =>
      isRestrictedId(ref.id) && format.language === "tr" ? "Erişim yok" : ref.name || ref.id,
    );
    return names.length ? names.join(", ") : null;
  }

  if (isFileField(field)) return fileNames(value) || null;

  if (isSubform(field)) {
    const count = subformRows(value).length;
    return count
      ? translator(format.language === "tr" ? "tr" : "en")("recordUi.subform.rows", { count })
      : null;
  }

  if (field.dataType === "currency" && typeof value === "number") {
    return formatCurrency(value, options?.currencyCode ?? amountCurrencyCode(format), format);
  }

  if (
    options?.groupFormulaDecimals !== false &&
    field.dataType === "double" &&
    field.formula &&
    !field.percent &&
    typeof value === "number"
  ) {
    return formatNumber(value, { ...format, maximumFractionDigits: field.decimalPlaces ?? 2 });
  }

  // Typed integers and decimals carry no group sign.
  if ((field.dataType === "integer" || field.dataType === "double") && typeof value === "number") {
    const number = formatNumberInput(value, format, historyDurationDigits(field));
    if (!field.percent) return number;
    return format.language === "tr" ? `%${number}` : `${number}%`;
  }

  if (typeof value === "string") return value;
  // Text-only surfaces (boards, search results); lists and detail draw a checkbox instead.
  if (typeof value === "boolean")
    return translator(format.language === "tr" ? "tr" : "en")(
      value ? "criteria.yes" : "criteria.no",
    );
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

const NUMERIC_TYPES = ["integer", "double", "currency", "bigint"];

/** One side of a recorded change. Dates and numbers are stored raw; they read like the field. */
export function changeText(
  change: HistoryChange,
  side: "old" | "new",
  format: FormatOptions,
): string | null {
  const field = change as unknown as FieldDefinition;
  const display = side === "old" ? change.oldDisplay : change.newDisplay;
  const raw = change[side] ?? display;
  if (raw === null || raw === "") return null;
  if (change.dataType === "boolean")
    return valueText(field, raw === true || raw === "true", {}, format);
  if (NUMERIC_TYPES.includes(change.dataType) && Number.isFinite(Number(raw)))
    return valueText(field, Number(raw), {}, format);
  if (["date", "datetime"].includes(change.dataType) && typeof raw === "string")
    return valueText(field, raw, {}, format);
  return display;
}
