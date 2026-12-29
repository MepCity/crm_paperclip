import type { ArgumentType, FunctionArgument } from "./model";
import { fitsArgument, HIDDEN, isSecretName } from "./model";

const MAX_DEPTH = 50;
/** The character NUL and halves of a surrogate pair: the database stores neither. */
const UNSTORABLE = /[\0\ud800-\udfff]/gu;
/** A value from outside that cannot be used: nested too deeply or made to change prototypes. */
export class UnusableValueError extends Error {
  override name = "UnusableValueError";
}

/**
 * A copy of a value the code made, safe to hand to our services and to store: bounded in depth,
 * without keys that change a prototype and without characters the database refuses.
 */
export function clean(
  value: unknown,
  text: (text: string) => string = (same) => same,
  number: (number: number) => unknown = (same) => same,
): unknown {
  const visit = (current: unknown, depth: number): unknown => {
    if (typeof current === "string") return text(current.replace(UNSTORABLE, ""));
    if (typeof current === "number") return number(current);
    if (typeof current !== "object" || current === null) return current;
    if (depth >= MAX_DEPTH) throw new UnusableValueError();
    if (Array.isArray(current)) return current.map((item) => visit(item, depth + 1));
    return Object.fromEntries(
      Object.entries(current).map(([key, item]) => {
        if (key === "__proto__") throw new UnusableValueError();
        return [String(visit(key, depth)), visit(item, depth + 1)];
      }),
    );
  };
  return visit(value, 0);
}

/** Texts shorter than this are found in any other text by chance. */
const FOUND_BY_CHANCE = 3;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** The text itself and as it stands in JSON, also in JSON that is a text of other JSON. */
const written = (text: string) =>
  [...text]
    .map((sign) => {
      const escaped = JSON.stringify(sign).slice(1, -1);
      if (sign === "\\") return "\\\\+";
      if (sign === '"' || sign === "/") return `\\\\*${literal(sign)}`;
      return escaped === sign ? literal(sign) : `(?:${sign}|\\\\+${literal(escaped.slice(1))})`;
    })
    .join("");
/** A short secret counts where it stands on its own: 7 is not a part of 17, nor "le" of "table". */
function secretPattern(secret: string): string {
  if (secret.length >= FOUND_BY_CHANCE) return written(secret);
  const kind = (sign = "") =>
    /\p{L}/u.test(sign) ? "\\p{L}" : /\d/.test(sign) ? "\\d" : undefined;
  const before = kind([...secret][0]);
  const after = kind([...secret].at(-1));
  return `${before ? `(?<!${before})` : ""}${written(secret)}${after ? `(?!${after})` : ""}`;
}

/**
 * Takes the values of secret arguments out of everything a run leaves behind: as text, as number
 * and as they are written in JSON. Yes and no are no secrets: hiding every one of them would tell the value.
 */
export function secretMask(values: Readonly<Record<string, unknown>>) {
  const secrets = new Set<string>();
  const numbers = new Set<number>();
  let pattern: RegExp | null = null;
  const collect = (value: unknown, secret: boolean) => {
    if (typeof value === "object" && value !== null)
      for (const [key, item] of Object.entries(value))
        collect(item, secret || (!Array.isArray(value) && isSecretName(key)));
    else if (secret && (typeof value === "string" || typeof value === "number")) {
      const word = String(value).replace(UNSTORABLE, "");
      if (!word.trim() || secrets.has(word)) return;
      secrets.add(word);
      const number = Number(word);
      if (Number.isFinite(number)) {
        numbers.add(number);
        // "0123" can come back as 123, and that as a text.
        secrets.add(String(number));
      }
      pattern = null;
    }
  };
  collect(values, false);
  const text = (source: string) => {
    if (secrets.size === 0) return source;
    pattern ??= new RegExp(
      [...secrets]
        .sort((a, b) => b.length - a.length)
        .map(secretPattern)
        .join("|"),
      "gu",
    );
    return source.replace(pattern, HIDDEN);
  };
  const number = (source: number) => (numbers.has(source) ? HIDDEN : source);
  const shown = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return value.map(shown);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        isSecretName(key) && item !== null ? HIDDEN : shown(item),
      ]),
    );
  };
  return {
    add: (values: Readonly<Record<string, unknown>>) => collect(values, false),
    text,
    /** The arguments as the history shows them. */
    arguments: () => clean(shown(values), text, number) as Record<string, unknown>,
    value: (value: unknown) => clean(value, text, number),
  };
}

/** What every argument starts with: the given value or its default. Null when one does not fit. */
export function argumentValues(
  list: readonly FunctionArgument[],
  given: Readonly<Record<string, unknown>>,
): { values: Record<string, unknown>; wrong: string[] } {
  const wrong: string[] = [];
  const values = Object.fromEntries(
    list.map(({ name, type, value }) => {
      const chosen = Object.hasOwn(given, name) ? (given[name] ?? null) : value;
      if (!fitsArgument(type, chosen)) wrong.push(name);
      return [name, chosen];
    }),
  );
  return { values, wrong };
}

/** A record's value as an argument of another type; null when it has no such form. */
export function toArgument(type: ArgumentType, value: unknown): unknown {
  if (value === null || value === undefined || value === "") return null;
  const reference = value as { id?: unknown; module?: unknown; name?: unknown };
  switch (type) {
    case "string":
      if (typeof value !== "object") return String(value);
      return typeof reference.id === "string" ? reference.id : JSON.stringify(value);
    case "number": {
      const number = typeof value === "object" ? Number.NaN : Number(value);
      return Number.isFinite(number) ? number : null;
    }
    case "boolean":
      return value === true || value === "true";
    case "list":
      return Array.isArray(value) ? value : [value];
    case "record":
      return fitsArgument("record", value) ? { module: reference.module, id: reference.id } : null;
    case "map":
      return fitsArgument("map", value) ? value : null;
  }
}
