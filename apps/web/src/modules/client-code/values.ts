import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { lookupTargetModules } from "@crm/core/records";
import type { ScriptSight } from "./frame";

/** Longest text a field without a limit of its own takes from a script. */
const TEXT_MAX = 32_000;

/**
 * A value a script wants to put into a field, as the form would hold it; undefined when the field
 * cannot hold it. The server checks the saved record as always.
 */
export function acceptedValue(field: FieldDefinition, value: unknown): FieldValue | undefined {
  if (value === null || value === undefined || value === "") return null;
  const texts = (list: unknown): list is string[] =>
    Array.isArray(list) && list.length <= 200 && list.every((item) => typeof item === "string");
  const options = field.picklist?.map(({ storedValue }) => storedValue);
  switch (field.dataType) {
    case "text":
    case "textarea":
    case "email":
    case "phone":
    case "website":
      return typeof value === "string" && value.length <= (field.maxLength ?? TEXT_MAX)
        ? value
        : undefined;
    case "bigint":
      return /^-?\d{1,18}$/.test(String(value)) ? String(value) : undefined;
    case "integer":
      return Number.isSafeInteger(value) ? (value as number) : undefined;
    case "currency":
    case "double":
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "picklist":
      return typeof value === "string" && (!options || options.includes(value)) ? value : undefined;
    case "multiselectpicklist":
      return texts(value) && value.every((item) => !options || options.includes(item))
        ? [...new Set(value)]
        : undefined;
    case "date":
      return typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value))
        ? value
        : undefined;
    case "datetime":
      return typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) &&
        !Number.isNaN(Date.parse(value))
        ? new Date(value).toISOString()
        : undefined;
    case "ownerlookup":
      return typeof value === "string" && value.length <= 100 ? value : undefined;
    case "lookup":
    case "multi_module_lookup": {
      const { module, id, name } = value as { module?: unknown; id?: unknown; name?: unknown };
      if (typeof id !== "string" || !id || id.length > 100 || typeof module !== "string")
        return undefined;
      if (!lookupTargetModules(field).includes(module)) return undefined;
      return { module, id, ...(typeof name === "string" ? { name: name.slice(0, 255) } : {}) };
    }
    default:
      return undefined;
  }
}

/** The fields a person sees, as a script is told about them. */
export function sightOf(
  fields: readonly FieldDefinition[],
  values: Readonly<Record<string, unknown>>,
  about: {
    label?: (field: FieldDefinition) => string;
    required?: (field: FieldDefinition) => boolean;
    readOnly?: (field: FieldDefinition) => boolean;
  } = {},
): ScriptSight["fields"] {
  return Object.fromEntries(
    fields.map((field) => [
      field.apiName,
      {
        label: about.label?.(field) ?? field.label,
        type: field.dataType,
        value: values[field.apiName] ?? null,
        required: about.required?.(field) ?? field.required,
        readOnly: field.readOnly || (about.readOnly?.(field) ?? false),
        ...(field.picklist
          ? { options: field.picklist.map(({ storedValue }) => storedValue) }
          : {}),
      },
    ]),
  );
}
