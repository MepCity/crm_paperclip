import { ValidationError } from "@crm/core/errors";
import type { ListSettings, SettingsChange } from "@crm/core/records";

const refuse = (): never => {
  throw new ValidationError({ settings: ["Invalid value."] });
};

/** As many columns as a view can have. */
const MAX_NAMES = 500;
const isName = (value: unknown) => typeof value === "string" && /^\w{1,140}$/.test(value);
const isNames = (value: unknown) =>
  Array.isArray(value) && value.length > 0 && value.length <= MAX_NAMES && value.every(isName);
const isWhole = (value: unknown, max: number) =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max;
const isFlag = (value: unknown) => typeof value === "boolean";
const isWidths = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length <= MAX_NAMES &&
  Object.entries(value).every(([name, width]) => isName(name) && isWhole(width, 5000));

type Check = readonly [key: keyof ListSettings, usable: (value: unknown) => boolean];
/** The names on the wire of what a person sets for one view. */
export const VIEW_SETTINGS = {
  columns: ["columns", isNames],
  fixed: ["fixed", isNames],
  widths: ["widths", isWidths],
  wrap_text: ["wrapText", isFlag],
} as const satisfies Record<string, Check>;
/** And for the lists of a module. */
export const MODULE_SETTINGS = {
  presentation: ["presentation", (value: unknown) => /^[a-z]{1,30}$/.test(String(value))],
  filter_open: ["filterOpen", isFlag],
  per_page: ["perPage", (value: unknown) => isWhole(value, 200)],
} as const satisfies Record<string, Check>;

/** Reads settings a client sent; null takes one off where that is allowed. */
export function decodeListSettings(
  value: unknown,
  known: Readonly<Record<string, Check>>,
  { nulls = true }: { nulls?: boolean } = {},
): SettingsChange<ListSettings> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse();
  return Object.fromEntries(
    Object.entries(value).map(([name, setting]) => {
      const check = Object.hasOwn(known, name) ? known[name] : undefined;
      if (!check || !((nulls && setting === null) || check[1](setting))) return refuse();
      return [check[0], setting];
    }),
  );
}

const WIRE_NAMES = new Map(
  Object.entries({ ...VIEW_SETTINGS, ...MODULE_SETTINGS }).map(([name, [key]]) => [
    key as string,
    name,
  ]),
);
/** The same settings with their names on the wire. */
export const encodeListSettings = (
  settings: SettingsChange<ListSettings>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(settings).flatMap(([key, value]) => {
      const name = WIRE_NAMES.get(key);
      return name && value !== undefined ? [[name, value]] : [];
    }),
  );
/** What the server sent; a setting this version does not know is left out. */
export function readListSettings(settings: Readonly<Record<string, unknown>>): ListSettings {
  const known: Readonly<Record<string, Check>> = { ...VIEW_SETTINGS, ...MODULE_SETTINGS };
  return Object.fromEntries(
    Object.entries(settings).flatMap(([name, value]) => {
      const check = Object.hasOwn(known, name) ? known[name] : undefined;
      return check ? [[check[0], value]] : [];
    }),
  );
}
