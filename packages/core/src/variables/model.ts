import { z } from "zod";
import { isRecordDay, toRecordInstant } from "../format";

/** Types of a value, named as the reference's API names them. */
export const VARIABLE_TYPES = [
  "text",
  "integer",
  "percent",
  "decimal",
  "currency",
  "date",
  "datetime",
  "email",
  "phone",
  "url",
  "textarea",
  "checkbox",
  "long",
] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];

/** The default group and these; one group holds `perGroup` variables. */
export const VARIABLE_LIMITS = { groups: 10, perGroup: 25, text: 255, textarea: 5_000 } as const;

const NUMBERS: readonly VariableType[] = ["integer", "percent", "decimal", "currency"];
export const isNumberType = (type: VariableType) => NUMBERS.includes(type);

const apiName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,49}$/);
const name = z.string().trim().min(1, "required").max(100);
const description = z.string().trim().max(1000).default("");

export const variableGroupInputSchema = z.object({ name, apiName, description });
export const variableChangeSchema = z.object({
  name,
  apiName,
  description,
  inTemplates: z.boolean().default(false),
  value: z.unknown().default(null),
});
export const variableInputSchema = variableChangeSchema.extend({
  type: z.enum(VARIABLE_TYPES),
  groupId: z.uuid("required"),
});
export type VariableGroupInput = z.infer<typeof variableGroupInputSchema>;
export type VariableChange = z.input<typeof variableChangeSchema>;
export type VariableInput = z.input<typeof variableInputSchema>;

export interface Variable {
  id: string;
  groupId: string;
  name: string;
  apiName: string;
  description: string;
  type: VariableType;
  /** As text whatever the type is; null without a value. */
  value: string | null;
  inTemplates: boolean;
  revision: number;
  updatedAt: string;
  updatedBy: string;
}
export interface VariableGroup {
  id: string;
  name: string;
  apiName: string;
  description: string;
  isDefault: boolean;
  revision: number;
  variables: Variable[];
}

export type { NamedBy } from "../functions/naming";

/**
 * The text a value is stored as; `undefined` when it does not fit the type. Numbers are written
 * plainly (`1234.5`), instants in UTC, a checkbox as `true` or `false`.
 */
export function storedValue(type: VariableType, raw: unknown): string | null | undefined {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") return;
  const text = String(raw).trim();
  if (text === "" && type !== "textarea") return null;
  const upTo = (length: number) => (text.length <= length ? text : undefined);
  switch (type) {
    case "text":
      return typeof raw === "boolean" || /[\r\n]/.test(text)
        ? undefined
        : upTo(VARIABLE_LIMITS.text);
    case "textarea":
      return typeof raw === "string" && raw.length <= VARIABLE_LIMITS.textarea ? raw : undefined;
    case "integer":
      return /^-?\d{1,9}$/.test(text) ? String(Number(text)) : undefined;
    case "long":
      return /^-?\d{1,18}$/.test(text) ? BigInt(text).toString() : undefined;
    case "percent":
    case "decimal":
    case "currency":
      return /^-?\d{1,16}(\.\d{1,9})?$/.test(text) ? text : undefined;
    case "date":
      return isRecordDay(text) ? text : undefined;
    case "datetime":
      return toRecordInstant(text) ?? undefined;
    case "checkbox":
      return text === "true" || text === "false" ? text : undefined;
    case "email":
      return z.email().safeParse(text).success ? upTo(VARIABLE_LIMITS.text) : undefined;
    case "phone":
      return /^[+\d][\d\s().\-/]{0,49}$/.test(text) ? text : undefined;
    case "url":
      return /^https?:\/\/[^\s/]+\S*$/i.test(text) && URL.canParse(text)
        ? upTo(VARIABLE_LIMITS.text)
        : undefined;
  }
}

/** The value as code works with it: numbers and yes/no as such, everything else as text. */
export function typedValue({
  type,
  value,
}: Pick<Variable, "type" | "value">): string | number | boolean | null {
  if (value === null) return type === "checkbox" ? false : null;
  if (type === "checkbox") return value === "true";
  // A long number has more digits than a number of the language keeps exactly.
  return isNumberType(type) ? Number(value) : value;
}
