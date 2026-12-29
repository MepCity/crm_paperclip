import { zonedDay } from "../../format";
import type { FieldDataType, FieldDefinition, FieldValue } from "../contract";
import { Fraction, roundAmount } from "../decimal";
import { isJsonObject } from "../json";
import {
  type FormulaScope,
  type FormulaType,
  type FormulaValue,
  formulaFunction,
  MAX_FORMULA_TEXT,
  momentOf,
} from "./functions";
import { FormulaError, type FormulaNode, parseFormula } from "./parse";

export { FORMULA_FUNCTIONS, type FormulaType } from "./functions";
export { FORMULA_ERRORS, FormulaError, type FormulaErrorKey, MAX_FORMULA_LENGTH } from "./parse";

/** What a formula field is worked out from. Its result has the data type of the field. */
export interface FormulaFormat {
  /** Fields are written as `${Api_Name}`, also with their module in front. */
  expression: string;
  /** Whether an empty field makes the result empty, or counts as 0 or an empty text. */
  blank: "empty" | "zero";
  /** `Now()` is the current moment instead of the last time the record was saved. */
  autoRefresh?: true;
}

/** Types a formula can give, in the order they are offered. */
export const FORMULA_RETURN_TYPES = [
  "double",
  "currency",
  "text",
  "date",
  "datetime",
  "boolean",
] as const satisfies readonly FieldDataType[];
export const MAX_REFRESHING_FORMULAS = 2;
/** Work one record may cost; the longest honest formula needs a small part of it. */
const BUDGET = 250_000;

const TYPES: Partial<Record<FieldDataType, FormulaType>> = {
  autonumber: "string",
  text: "string",
  textarea: "string",
  email: "string",
  phone: "string",
  website: "string",
  picklist: "string",
  multiselectpicklist: "string",
  lookup: "string",
  integer: "number",
  bigint: "number",
  double: "number",
  currency: "number",
  boolean: "boolean",
  date: "date",
  datetime: "datetime",
};

/** The kind of value a field has in a formula; undefined when formulas cannot use it. */
export const formulaTypeOf = (
  field: Pick<FieldDefinition, "dataType" | "apiName">,
): FormulaType | undefined => (field.apiName === "Tag" ? undefined : TYPES[field.dataType]);

function readValue(
  field: FieldDefinition,
  value: FieldValue | undefined,
  scope: FormulaScope,
): FormulaValue | null {
  if (value === null || value === undefined || value === "") return null;
  switch (TYPES[field.dataType]) {
    case "number": {
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    }
    case "boolean":
      return value === true;
    case "date":
      return typeof value === "string" ? value.slice(0, 10) : null;
    case "datetime": {
      if (typeof value !== "string") return null;
      const at = /^\d{4}-\d\d-\d\d$/.test(value)
        ? momentOf(value, scope.timeZone)
        : Date.parse(value);
      return Number.isFinite(at) ? at : null;
    }
    default: {
      const shown = (item: unknown) =>
        field.picklist?.find((option) => option.storedValue === item)?.displayValue ?? String(item);
      if (Array.isArray(value)) return value.length ? value.map(shown).join(";") : null;
      if (isJsonObject(value)) return typeof value.name === "string" ? value.name : null;
      return shown(value);
    }
  }
}

type Fields = Readonly<Record<string, FieldValue>>;
interface Run extends FormulaScope {
  fields: Fields;
  zero: boolean;
}
type Compiled = { type: FormulaType; run: (scope: Run) => FormulaValue | null };

export interface CompiledFormula {
  /** API names of the fields it reads. */
  uses: ReadonlySet<string>;
  /** The value for a record, whose own formula fields have to be worked out before. */
  value(fields: Fields, options: { now: number; timeZone: string }): FieldValue;
}

/** Last save of a record; what `Now()` means in a formula that does not refresh by itself. */
const SAVED = "Modified_Time";

const EMPTY: Readonly<Partial<Record<FormulaType, FormulaValue>>> = {
  number: 0,
  string: "",
  boolean: false,
};

/** A long text costs work by its length, so repeating one cannot grow without end. */
function charged(value: FormulaValue | null, scope: Run): FormulaValue | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return value;
  scope.budget -= value.length;
  return value.length > MAX_FORMULA_TEXT ? null : value;
}

function compileNode(
  node: FormulaNode,
  fieldOf: (name: string) => FieldDefinition | undefined,
  uses: Set<string>,
): Compiled {
  if (node.kind === "literal") {
    const { value } = node;
    const type = typeof value as "number" | "string" | "boolean";
    return { type, run: () => value };
  }
  if (node.kind === "field") {
    const field = fieldOf(node.name);
    const type = field && formulaTypeOf(field);
    if (!field || !type) throw new FormulaError("formulaField", { field: node.name });
    uses.add(field.apiName);
    return {
      type,
      run: (scope) => {
        const value = charged(readValue(field, scope.fields[field.apiName], scope), scope);
        return value ?? (scope.zero || type === "boolean" ? (EMPTY[type] ?? null) : null);
      },
    };
  }
  const { name, at } = node;
  const fn = formulaFunction(name);
  if (!fn) throw new FormulaError("formulaFunction", { name });
  const count = node.args.length;
  if (
    count < Math.max(fn.takes.length - (fn.optional ?? 0), fn.more ? 1 : 0) ||
    (!fn.more && count > fn.takes.length)
  )
    throw new FormulaError("formulaArguments", { name: fn.name });
  const wrongValue = (index: number): never => {
    throw new FormulaError("formulaValue", {
      name: fn.name === "negate" ? "-" : fn.name,
      at: String((node.args[index]?.at ?? at) + 1),
    });
  };
  if (fn.name === "Now" && fieldOf(SAVED)) uses.add(SAVED);
  const args = node.args.map((argument) => compileNode(argument, fieldOf, uses));
  const types = args.map((argument) => argument.type);
  const day = (type: FormulaType | undefined) => type === "date" || type === "datetime";
  const alike = fn.takes.flatMap((take, index) => (take === "same" ? [index] : []));
  const [first = 0, second = 0] = alike;
  // Days and moments can be compared; both are moments then.
  const mixed = types[first] !== types[second] && day(types[first]) && day(types[second]);
  if (types[first] !== types[second] && !mixed) wrongValue(second);
  if (fn.name === "+" && !["number", "string"].includes(types[0] ?? "")) wrongValue(0);
  const moments = args.map((_, index) => {
    const take = fn.takes[Math.min(index, fn.takes.length - 1)];
    if (take === "moment" && !day(types[index])) wrongValue(index);
    if (!["moment", "same", "any"].includes(take ?? "") && take !== types[index]) wrongValue(index);
    return types[index] === "date" && (take === "moment" || (take === "same" && mixed));
  });
  let unit = "";
  if (fn.unit) {
    const written = node.args[fn.unit.at];
    const choices = fn.unit.of;
    unit = written?.kind === "literal" ? String(written.value) : "";
    if (!choices.some((choice) => choice.toLowerCase() === unit.toLowerCase()))
      throw new FormulaError("formulaUnit", { name: fn.name, units: choices.join(", ") });
  }
  const type =
    typeof fn.gives === "function"
      ? fn.gives(types, unit)
      : fn.gives === "same"
        ? mixed
          ? "datetime"
          : (types[first] as FormulaType)
        : fn.gives;
  const read = (index: number, scope: Run) => {
    const value = args[index]?.run(scope) ?? null;
    return moments[index] && typeof value === "string" ? momentOf(value, scope.timeZone) : value;
  };
  if (fn.name === "If")
    return {
      type,
      run: (scope) => {
        const holds = read(0, scope);
        return holds === null ? null : read(holds ? 1 : 2, scope);
      },
    };
  if (fn.name === "IsEmpty")
    return {
      type,
      run: (scope) => {
        const zero = scope.zero;
        // Asking whether a value is empty must not fill it in first.
        scope.zero = false;
        const value = read(0, scope);
        scope.zero = zero;
        return value === null || value === "";
      },
    };
  return {
    type,
    run: (scope) => {
      scope.budget -= 1 + args.length;
      if (scope.budget < 0) return null;
      const values: FormulaValue[] = [];
      for (let index = 0; index < args.length; index++) {
        const value = read(index, scope);
        if (value === null) return null;
        values.push(value);
      }
      return charged(fn.run(values, scope, types), scope);
    },
  };
}

function resultOf(
  field: Pick<FieldDefinition, "dataType" | "decimalPlaces">,
  type: FormulaType,
  value: FormulaValue | null,
  timeZone: string,
): FieldValue {
  if (value === null || value === "") return null;
  switch (field.dataType) {
    case "double":
    case "currency": {
      const places = field.decimalPlaces ?? 2;
      const number =
        value instanceof Fraction ? value.round(places) : roundAmount(value as number, places);
      return Math.abs(number) < 1e15 ? number : null;
    }
    case "date":
    case "datetime": {
      const at = typeof value === "string" ? momentOf(value, timeZone) : (value as number);
      // Years a record may not carry cannot be shown or filtered either.
      if (!(at > Date.UTC(1900, 0, 2) && at < Date.UTC(2100, 11, 31))) return null;
      if (field.dataType === "datetime") return new Date(at).toISOString();
      return type === "date" ? (value as string) : zonedDay(at, timeZone);
    }
    default:
      return value as string | boolean;
  }
}

const RESULTS: Partial<Record<FieldDataType, readonly FormulaType[]>> = {
  double: ["number"],
  currency: ["number"],
  text: ["string"],
  date: ["date", "datetime"],
  datetime: ["date", "datetime"],
  boolean: ["boolean"],
};

/** Reads, checks and prepares a formula. Throws a `FormulaError` that says what is wrong. */
export function compileFormula(
  field: Pick<FieldDefinition, "dataType" | "decimalPlaces">,
  { expression, blank, autoRefresh }: FormulaFormat,
  fields: readonly FieldDefinition[],
  module?: string,
): CompiledFormula {
  const byName = new Map(fields.map((candidate) => [candidate.apiName, candidate]));
  const uses = new Set<string>();
  const compiled = compileNode(
    parseFormula(expression),
    (name) => {
      const dot = name.indexOf(".");
      if (dot < 0) return byName.get(name);
      return module && name.slice(0, dot) !== module ? undefined : byName.get(name.slice(dot + 1));
    },
    uses,
  );
  if (!RESULTS[field.dataType]?.includes(compiled.type)) throw new FormulaError("formulaReturn");
  if (autoRefresh) uses.delete(SAVED);
  return {
    uses,
    value(values, { now, timeZone }) {
      const saved = values[SAVED];
      const at = autoRefresh || typeof saved !== "string" ? now : Date.parse(saved);
      const scope = { fields: values, zero: blank === "zero", timeZone, now: at, budget: BUDGET };
      const result = compiled.run(scope);
      return resultOf(field, compiled.type, scope.budget < 0 ? null : result, timeZone);
    },
  };
}
