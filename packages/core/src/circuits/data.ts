import type { CircuitCase } from "./model";

/** The whole of the data. */
export const ROOT = "$";
const PATH = /^\$(?:\.[\p{L}_$][\p{L}\p{N}_$]*|\[\d{1,4}\])*$/u;
const PART = /\.([\p{L}_$][\p{L}\p{N}_$]*)|\[(\d{1,4})\]/gu;

export const isPath = (text: string): boolean => PATH.test(text) && !text.includes(".__proto__");
const parts = (path: string) =>
  [...path.matchAll(PART)].map(([, key, index]) => key ?? Number(index));

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value at a path; undefined when nothing stands there. */
export function readPath(data: unknown, path: string): unknown {
  let current = data;
  for (const part of parts(path)) {
    if (typeof part === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[part];
    } else {
      if (!isObject(current) || !Object.hasOwn(current, part)) return undefined;
      current = current[part];
    }
  }
  return current;
}

/** The data with a value put in at a path; what is in the way of its keys is replaced. */
export function writePath(data: unknown, path: string, value: unknown): unknown {
  const put = (current: unknown, [part, ...rest]: (string | number)[]): unknown =>
    part === undefined
      ? value
      : {
          ...(isObject(current) ? current : {}),
          [part]: put(
            isObject(current) && Object.hasOwn(current, part) ? current[part] : undefined,
            rest,
          ),
        };
  return put(data, parts(path));
}

const isBlank = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (typeof value === "object" && Object.keys(value).length === 0);
const asText = (value: unknown) =>
  typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");

/** Numbers compare as numbers, everything else as text; that also orders dates. */
function compare(value: unknown, wanted: string): number | null {
  if (typeof value === "number") {
    const number = wanted.trim() === "" ? Number.NaN : Number(wanted);
    return Number.isNaN(number) ? null : value - number;
  }
  if (isBlank(value) || typeof value === "object") return null;
  const text = asText(value);
  return text === wanted ? 0 : text < wanted ? -1 : 1;
}

function holds(data: unknown, { path, comparator, value: wanted }: CircuitCase["conditions"][0]) {
  const value = readPath(data, path);
  const order = compare(value, wanted);
  const includes = Array.isArray(value)
    ? value.some((item) => asText(item) === wanted)
    : !isBlank(value) && asText(value).includes(wanted);
  switch (comparator) {
    case "equal":
      return order === 0;
    case "not_equal":
      return order !== 0;
    case "less_than":
      return order !== null && order < 0;
    case "less_equal":
      return order !== null && order <= 0;
    case "greater_than":
      return order !== null && order > 0;
    case "greater_equal":
      return order !== null && order >= 0;
    case "contains":
      return includes;
    case "not_contains":
      return !includes;
    case "starts_with":
      return !isBlank(value) && asText(value).startsWith(wanted);
    case "ends_with":
      return !isBlank(value) && asText(value).endsWith(wanted);
    case "is_empty":
      return isBlank(value);
    case "is_not_empty":
      return !isBlank(value);
  }
}
export const caseHolds = (data: unknown, { match, conditions }: CircuitCase): boolean =>
  match === "all"
    ? conditions.every((condition) => holds(data, condition))
    : conditions.some((condition) => holds(data, condition));

export const dataSize = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value) ?? "").length;
