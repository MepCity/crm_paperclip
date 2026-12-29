import { parseAlarm, parseRepeat, repeatRule } from "@crm/core/activity-automation/values";
import { numberTooLarge } from "@crm/core/errors";
import { isRecordInstant, numberExceedsLimits, parseNumberInput } from "@crm/core/format";
import { enteredField, isMaskText } from "@crm/core/masking/model";
import {
  coordinateRange,
  type FieldDefinition,
  type FieldValue,
  isCheckbox,
  isEmailAddress,
  isFileField,
  isSubform,
  isValidPhone,
  isValidWebsite,
  recordFiles,
  subformColumns,
  subformRows,
} from "@crm/core/records";
import { isCalendarDate } from "@/lib/records/calendar-date";
import { isUploading } from "../files/uploading";
import { normalizeFormValue, textValue } from "./form-model";

export function validationEmptyMessage(label: string): string {
  return `${label} cannot be empty.`;
}

export function validationFormatMessage(label: string): string {
  return `Please enter a valid ${label}.`;
}

export function validationLookupMessage(label: string): string {
  return `Choose an existing record for ${label}.`;
}

/** Validation sentences in the interface language; English when absent. */
export type ValidationTexts = {
  empty: (label: string) => string;
  format: (label: string) => string;
  lookup: (label: string) => string;
  uploading: (label: string) => string;
  numberTooLarge?: (value: string | number, field: FieldDefinition) => string | undefined;
};

const ENGLISH_TEXTS: ValidationTexts = {
  empty: validationEmptyMessage,
  format: validationFormatMessage,
  lookup: validationLookupMessage,
  numberTooLarge: (value, field) =>
    oversizedNumber(value, field, { locale: "en-US" }) ? numberTooLarge().text : undefined,
  uploading: (label) => `Wait until the files of ${label} are uploaded.`,
};

export function oversizedNumber(
  value: string | number,
  field: FieldDefinition,
  format: Parameters<typeof parseNumberInput>[1],
): boolean {
  const limits = { maximumDigits: field.maxLength, integer: field.dataType === "integer" };
  if (typeof value === "number") return numberExceedsLimits(value, limits);
  const parsed = parseNumberInput(value, format, limits);
  return parsed.kind === "invalid" && parsed.reason === "tooLarge";
}

function textsFor(formatEmpty?: ((label: string) => string) | ValidationTexts): ValidationTexts {
  if (!formatEmpty) return ENGLISH_TEXTS;
  return typeof formatEmpty === "function" ? { ...ENGLISH_TEXTS, empty: formatEmpty } : formatEmpty;
}

export const isEmailFormatValid = isEmailAddress;

function skippedField(field: FieldDefinition): boolean {
  return (
    field.readOnly || field.dataType === "profileimage" || field.dataType === "multi_module_lookup"
  );
}

/** A required `MM:SS` duration of 0:00 counts as empty. */
function isZeroDuration(value: FieldValue): boolean {
  return typeof value === "string" && /^0+:0+$/.test(value);
}

function validateField(
  shown: FieldDefinition,
  value: FieldValue | undefined,
  label: string,
  texts: ValidationTexts,
  saved?: FieldValue,
): string | undefined {
  // A mask stands for a value that is not touched.
  if (skippedField(shown) || (shown.masked && isMaskText(value))) return undefined;
  const field = enteredField(shown);
  const normalized = normalizeFormValue(field, value);
  // A checkbox that nobody touched is unticked, which is an answer.
  if (field.required && !isCheckbox(field) && (normalized === null || isZeroDuration(normalized)))
    return texts.empty(label);
  if (normalized === null) return undefined;

  if (isFileField(field) && recordFiles(normalized).some(isUploading))
    return texts.uploading(label);

  // Typed text that was never matched to a record must not be dropped by the save.
  if (field.dataType === "lookup" && typeof normalized === "string") return texts.lookup(label);

  // Like the server: a value stored before a rule existed never blocks an edit of another field.
  const untouched = saved !== undefined && textValue(value) === textValue(saved);

  if (field.dataType === "email" && !untouched) {
    const text = textValue(normalized);
    if (text && !isEmailFormatValid(text)) return texts.format(label);
  }

  if ((field.dataType === "phone" || field.dataType === "website") && !untouched) {
    const text = textValue(value);
    if (text && !(field.dataType === "phone" ? isValidPhone(text) : isValidWebsite(text)))
      return texts.format(label);
  }

  // The form input keeps the typed shape, so a day that never happened (`2026-02-30`) reaches the
  // model and is reported here rather than dropped. So does an entry that is not a full day yet
  // (`15.02.202`): it is not the same as a cleared field, which stays null above.
  if (field.dataType === "date") {
    if (typeof normalized !== "string" || !isCalendarDate(normalized)) return texts.format(label);
  }

  if (field.dataType === "datetime") {
    if (typeof normalized !== "string" || !isRecordInstant(normalized)) return texts.format(label);
  }

  if (typeof normalized === "object") {
    if (field.dataType === "ALARM" && "ALARM" in normalized && !parseAlarm(normalized))
      return texts.format(label);
    if (
      field.dataType === "RRULE" &&
      "RRULE" in normalized &&
      !parseRepeat(normalized) &&
      JSON.stringify(normalized) !== JSON.stringify(saved)
    )
      return texts.format(label);
  }

  // A numeric input hands over the typed text while it is not a number the field accepts.
  if (
    field.dataType === "integer" ||
    field.dataType === "double" ||
    field.dataType === "currency"
  ) {
    if (untouched) return undefined;
    if (typeof normalized === "number" || typeof normalized === "string") {
      const sizeError = texts.numberTooLarge?.(normalized, field);
      if (sizeError) return sizeError;
    }
  }
  if (field.dataType === "integer") {
    if (!Number.isInteger(normalized)) return texts.format(label);
  }

  // A long integer stays digit text in the form, so anything else that was typed — a letter, a
  // decimal separator, an inner space — is reported here instead of reaching the service.
  if (field.dataType === "bigint") {
    // A record-array field (Meeting participants) carries its own list shape.
    if (field.acceptsJsonArray && Array.isArray(normalized)) return undefined;
    // Built-in long integers are account numbers and counts; an added number can be negative.
    const digits = field.custom ? /^-?\d+$/ : /^\d+$/;
    if (typeof normalized !== "string" || !digits.test(normalized)) return texts.format(label);
  }

  if (field.dataType === "double" || field.dataType === "currency") {
    if (!Number.isFinite(normalized)) return texts.format(label);
    // A coordinate off the globe is refused by the server as well (latitude 90, longitude 180).
    const range = coordinateRange(field.apiName);
    if (range !== undefined && Math.abs(normalized as number) > range) return texts.format(label);
  }

  return undefined;
}

export function validateRecordForm(
  fields: readonly FieldDefinition[],
  values: Record<string, FieldValue | undefined>,
  resolveLabel: (field: FieldDefinition) => string,
  formatEmpty?: ((label: string) => string) | ValidationTexts,
  /** The values the record already has; absent while creating. */
  saved?: Readonly<Record<string, FieldValue | undefined>>,
): Record<string, string> {
  const texts = textsFor(formatEmpty);
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const name = field.apiName;
    const message = validateField(field, values[name], resolveLabel(field), texts, saved?.[name]);
    if (message) errors[name] = message;
    else if (isSubform(field) && !field.readOnly) {
      const before = new Map(subformRows(saved?.[name]).map((row) => [row.id, row]));
      for (const [index, row] of subformRows(normalizeFormValue(field, values[name])).entries())
        for (const [column, text] of Object.entries(
          validateRecordForm(
            subformColumns(field),
            row as Record<string, FieldValue>,
            ({ label }) => label,
            formatEmpty,
            before.get(row.id) as Record<string, FieldValue> | undefined,
          ),
        ))
          errors[`${name}[${index}].${column}`] = text;
    }
  }
  // A repeat, and a reminder counted from the due date, mean nothing without that date.
  const due = fields.find((field) => field.apiName === "Due_Date" && !skippedField(field));
  if (due && !errors.Due_Date && !values.Due_Date) {
    const needsDate = fields.some(({ apiName, dataType }) => {
      const value = values[apiName];
      if (dataType === "RRULE") return repeatRule(value) !== null;
      return dataType === "ALARM" && parseAlarm(value)?.trigger.kind === "days";
    });
    if (needsDate) {
      const label = resolveLabel(due);
      errors.Due_Date = texts.empty(label);
    }
  }
  return errors;
}

/** The end of a range (To) may not be earlier than its start (From); the message sits under the end. */
export function validateRanges(
  ranges: readonly { start: string; end: string }[] | undefined,
  values: Record<string, FieldValue | undefined>,
  errors: Record<string, string>,
  resolveLabel: (apiName: string) => string,
  texts: ValidationTexts = ENGLISH_TEXTS,
): Record<string, string> {
  const next = { ...errors };
  for (const range of ranges ?? []) {
    if (next[range.start] || next[range.end]) continue;
    const start = values[range.start];
    const end = values[range.end];
    if (typeof start !== "string" || typeof end !== "string") continue;
    if (Date.parse(end) < Date.parse(start))
      next[range.end] = texts.format(resolveLabel(range.end));
  }
  return next;
}
