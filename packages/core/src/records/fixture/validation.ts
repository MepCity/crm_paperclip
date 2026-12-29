import { parseAlarm, parseRepeat } from "../../activity-automation/values";
import {
  type ErrorText,
  errorText,
  type FieldErrorInput,
  numberTooLarge,
  ValidationError,
} from "../../errors";
import {
  isRecordDay,
  isRecordInstant,
  MAX_RECORD_YEAR,
  MIN_RECORD_YEAR,
  numberExceedsLimits,
} from "../../format";
import { isCheckbox } from "../checkboxes";
import { isValidPhone, isValidWebsite } from "../contact-values";
import {
  type FieldDefinition,
  type FieldValue,
  lookupTargetModules,
  type RecordInput,
  type RecordWriteOptions,
} from "../contract";
import { isFileField, recordFiles } from "../files";
import { isJsonArray, isJsonObject } from "../json";
import { isMultiLookup, MAX_LINKED_RECORDS, singleLookup } from "../multi-lookup";
import { isOpenPicklist } from "../picklist-policy";
import { isSubform, subformRows } from "../subform";
import { coordinateRange, isEmailAddress } from "../value-rules";
import { checkRows, rowListErrors } from "./subforms";

function valueLength(value: FieldValue): number | undefined {
  if (typeof value === "string") return value.length;
  if (typeof value === "object" && value !== null && "id" in value)
    return typeof value.id === "string" ? value.id.length : undefined;
  return undefined;
}
export function isValidDateOnly(value: string): boolean {
  return isRecordDay(value);
}

export function acceptsFieldValue(field: FieldDefinition, value: FieldValue): boolean {
  if (value === null) return true;
  if (isMultiLookup(field))
    return (
      Array.isArray(value) &&
      value.length <= MAX_LINKED_RECORDS &&
      value.every((item) => item !== null && acceptsFieldValue(singleLookup(field), item))
    );
  if (isFileField(field) || (field.dataType === "profileimage" && Array.isArray(value)))
    return Array.isArray(value) && recordFiles(value).length === value.length;
  if (field.acceptsJsonArray) return isJsonArray(value);
  if (Array.isArray(value)) return false;
  switch (field.dataType) {
    case "ALARM":
    case "RRULE":
      return isJsonObject(value);
    case "integer":
      return typeof value === "number" && Number.isSafeInteger(value);
    case "currency":
    case "double":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "date":
      return typeof value === "string" && isValidDateOnly(value);
    case "datetime":
      return isRecordInstant(value);
    case "bigint":
      return typeof value === "string" && /^-?\d+$/.test(value);
    case "lookup":
    case "multi_module_lookup":
      return (
        typeof value === "object" &&
        "id" in value &&
        "module" in value &&
        typeof value.id === "string" &&
        typeof value.module === "string" &&
        (field.dataType !== "lookup" || lookupTargetModules(field).includes(value.module)) &&
        (value.name === undefined || typeof value.name === "string") &&
        Object.keys(value).every((key) => key === "id" || key === "module" || key === "name")
      );
    default:
      return typeof value === "string";
  }
}
/**
 * A text value (or a text item of a list) carrying a C0 control character other than tab,
 * line feed and carriage return, which multi-line text keeps (MEP-1518).
 */
function hasControlCharacter(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasControlCharacter);
  if (typeof value !== "string") return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return true;
  }
  return false;
}

/** What a refused value should have been; dates name the format because callers write them by hand. */
function typeMessage(field: FieldDefinition): ErrorText {
  if (field.dataType === "date")
    return errorText(
      "recordDateFormat",
      `Enter a real day between ${MIN_RECORD_YEAR} and ${MAX_RECORD_YEAR} as YYYY-MM-DD.`,
      { min: MIN_RECORD_YEAR, max: MAX_RECORD_YEAR },
    );
  if (field.dataType === "datetime")
    return errorText(
      "recordDateTimeFormat",
      `Enter a date and time between ${MIN_RECORD_YEAR} and ${MAX_RECORD_YEAR} as YYYY-MM-DDTHH:mm:ss with Z or an offset such as +03:00.`,
      { min: MIN_RECORD_YEAR, max: MAX_RECORD_YEAR },
    );
  return errorText("invalidFieldType", "Invalid field type.");
}

export function validateInput(
  input: RecordInput,
  partial: boolean,
  fields: readonly FieldDefinition[],
  managed: ReadonlySet<string>,
  previous?: Readonly<Record<string, FieldValue>>,
): void {
  const errors: FieldErrorInput = Object.create(null);
  let mandatory = false;
  for (const name of Object.keys(input)) {
    if (!fields.some((field) => field.apiName === name))
      errors[name] = [errorText("unknownField", "Unknown field.")];
  }
  for (const field of fields) {
    const present = Object.hasOwn(input, field.apiName);
    const value = input[field.apiName];
    if (present && (field.apiName === "Tag" || field.readOnly || managed.has(field.apiName))) {
      errors[field.apiName] = [errorText("systemManagedField", "This field is system managed.")];
      continue;
    }
    if (
      field.required &&
      field.dataType !== "address" &&
      (!partial || present) &&
      // Left out it is unticked, which is an answer.
      !isCheckbox(field) &&
      (value == null ||
        (typeof value === "string" && !value.trim()) ||
        ((["subform", "multiselectpicklist", "multiselectlookup", "ownerlookup"].includes(
          field.dataType,
        ) ||
          isFileField(field)) &&
          Array.isArray(value) &&
          value.length === 0))
    ) {
      mandatory = true;
      errors[field.apiName] = [errorText("requiredField", "This field is required.")];
    } else if (present) {
      if (
        typeof value === "number" &&
        !Number.isNaN(value) &&
        (field.dataType === "integer" ||
          field.dataType === "double" ||
          field.dataType === "currency")
      ) {
        if (previous?.[field.apiName] === value) continue;
        if (
          numberExceedsLimits(value, {
            maximumDigits: field.maxLength,
            integer: field.dataType === "integer",
          })
        ) {
          errors[field.apiName] = [numberTooLarge()];
          continue;
        }
      }
      if (value === undefined || !acceptsFieldValue(field, value))
        errors[field.apiName] = [typeMessage(field)];
      else if (isSubform(field)) {
        Object.assign(errors, rowListErrors(field, value));
        if (!errors[field.apiName]) {
          const before = new Map(
            subformRows(previous?.[field.apiName]).map((row) => [row.id, row]),
          );
          Object.assign(
            errors,
            checkRows(field, value, (cells, columns, row) => {
              try {
                validateInput(cells, false, columns, new Set(), before.get(row.id));
              } catch (error) {
                mandatory ||= error instanceof ValidationError && error.reason === "mandatory";
                throw error;
              }
            }),
          );
        }
      } else if (hasControlCharacter(value))
        errors[field.apiName] = [errorText("invalidCharacters", "Invalid characters.")];
      else if (
        !field.acceptsJsonArray &&
        field.dataType !== "ALARM" &&
        field.dataType !== "RRULE" &&
        field.maxLength !== undefined &&
        (valueLength(value) ?? 0) > field.maxLength
      )
        errors[field.apiName] = [errorText("valueTooLong", "Value is too long.")];
      else if (
        field.picklist &&
        !isOpenPicklist(field) &&
        value !== null &&
        !(Array.isArray(value)
          ? value.every((item) => field.picklist?.some((option) => option.storedValue === item))
          : field.picklist.some((option) => option.storedValue === value))
      )
        errors[field.apiName] = [errorText("listedOption", "Choose a listed option.")];
    }
  }
  if (Object.keys(errors).length)
    throw new ValidationError(errors, undefined, mandatory ? "mandatory" : "invalid");
}

const SOURCE_TIME_FIELDS = {
  createdTime: "Created_Time",
  modifiedTime: "Modified_Time",
  lastActivityTime: "Last_Activity_Time",
};
const SOURCE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;
/** Import-supplied timestamps must be UTC ISO 8601 instants. */
export function assertSourceTimes(times: RecordWriteOptions["sourceTimes"]) {
  for (const [key, value] of Object.entries(times ?? {}))
    if (value !== undefined && !(SOURCE_TIME.test(value) && Number.isFinite(Date.parse(value))))
      throw new ValidationError({
        [SOURCE_TIME_FIELDS[key as keyof typeof SOURCE_TIME_FIELDS]]: [
          errorText("sourceTimeFormat", "Enter a UTC date and time as YYYY-MM-DDTHH:mm:ssZ."),
        ],
      });
}

/**
 * Value rules every write path shares (form, API, import, mass update): an e-mail must be an
 * address, a phone number and a website must have their format and a coordinate must be on the
 * globe. Only values the caller changes are checked, so a
 * value stored before the rule existed never blocks an edit of another field (`previous`).
 */
export function validateValueRules(
  input: RecordInput,
  fields: readonly FieldDefinition[],
  previous?: Readonly<Record<string, FieldValue>>,
): void {
  const errors: FieldErrorInput = Object.create(null);
  for (const field of fields) {
    if (!Object.hasOwn(input, field.apiName)) continue;
    const value = input[field.apiName];
    if (value === null || value === undefined) continue;
    if (previous && previous[field.apiName] === value) continue;
    if (isSubform(field)) {
      const before = new Map(subformRows(previous?.[field.apiName]).map((row) => [row.id, row]));
      Object.assign(
        errors,
        checkRows(field, value, (cells, columns, row) =>
          validateValueRules(cells, columns, before.get(row.id)),
        ),
      );
      continue;
    }
    if (field.dataType === "email" && typeof value === "string" && !isEmailAddress(value.trim()))
      errors[field.apiName] = [errorText("invalidEmail", "Enter a valid e-mail address.")];
    if (field.dataType === "phone" && typeof value === "string" && !isValidPhone(value))
      errors[field.apiName] = [errorText("invalidPhone", "Enter a valid phone number.")];
    if (field.dataType === "website" && typeof value === "string" && !isValidWebsite(value))
      errors[field.apiName] = [errorText("invalidWebsite", "Enter a valid web address.")];
    if (typeof value === "object") {
      if (field.dataType === "RRULE" && "RRULE" in value && !parseRepeat(value))
        errors[field.apiName] = [errorText("invalidRepeatRule", "Enter a valid repeat rule.")];
      if (field.dataType === "ALARM" && "ALARM" in value && !parseAlarm(value))
        errors[field.apiName] = [errorText("invalidActivityReminder", "Enter a valid reminder.")];
    }
    const range = coordinateRange(field.apiName);
    if (range !== undefined && typeof value === "number" && Math.abs(value) > range)
      errors[field.apiName] = [
        errorText("coordinateRange", `Enter a value between -${range} and ${range}.`, {
          limit: range,
        }),
      ];
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
}
