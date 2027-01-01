import { z } from "zod";
import type { FieldDataType, FieldDefinition, FieldValue } from "../records/contract";
import { STAGE_HISTORY_COLUMNS } from "../records/picklist-history";
import { systemCalculations } from "../records/system-calculations";

// Read by screens too: nothing here touches the server.

export const MASKING_LIMITS = { fieldsPerModule: 20, characters: 100 } as const;

/** Kinds of field whose value can be masked. */
export const MASKED_TYPES = [
  "text",
  "email",
  "phone",
  "website",
  "date",
  "datetime",
  "integer",
  "currency",
  "double",
  "bigint",
] as const satisfies readonly FieldDataType[];
export type MaskedType = (typeof MASKED_TYPES)[number];

/**
 * What the mask covers: the whole value, its first or last characters, or one side of an address.
 * Everything but `full` is for texts, addresses and telephone numbers.
 */
export const MASK_STYLES = ["full", "first", "last", "email_name", "email_domain"] as const;
export type MaskStyle = (typeof MASK_STYLES)[number];

export const stylesOf = (type: string): readonly MaskStyle[] =>
  type === "email"
    ? MASK_STYLES
    : type === "text" || type === "phone"
      ? ["full", "first", "last"]
      : ["full"];

/** Fewer covered characters could not be told from a value that really holds an asterisk. */
export const MIN_STARS = 3;
const STAR = "*";
const stars = (count: number) => STAR.repeat(count);
/** The same length whatever is behind it, because the length of a value says something too. */
const FULL = stars(8);
const SIDE = stars(5);

/** Ways out of the application with a preference of their own. */
export const MASK_EXITS = ["thirdParty", "api", "export"] as const;
export type MaskExit = (typeof MASK_EXITS)[number];
/**
 * What leaves this way: the value itself, what the person may see, a substitute for everybody, or
 * no such field at all. From the most open to the strictest.
 */
export const EXIT_RULES = ["unmasked", "permission", "masked", "restrict"] as const;
export type ExitRule = (typeof EXIT_RULES)[number];
export const exitRules = (exit: MaskExit): readonly ExitRule[] =>
  exit === "thirdParty" ? EXIT_RULES.filter((rule) => rule !== "masked") : EXIT_RULES;

const maskRuleSchema = z
  .strictObject({
    style: z.enum(MASK_STYLES),
    /** How many characters `first` and `last` cover. */
    count: z.number().int().min(MIN_STARS).max(MASKING_LIMITS.characters).nullable(),
    /** Profiles that may see the value. */
    profiles: z.array(z.string().min(1).max(100)).max(500),
  })
  .refine(({ style, count }) => (style === "first" || style === "last") === (count !== null), {
    path: ["count"],
  });
export type MaskRule = z.infer<typeof maskRuleSchema>;

const name = z.string().min(1).max(100);
export const maskingInputSchema = z.strictObject({
  enabled: z.boolean(),
  fields: z.record(name, z.record(name, maskRuleSchema)),
  exits: z.strictObject({
    thirdParty: z.enum(EXIT_RULES).exclude(["masked"]),
    api: z.enum(EXIT_RULES),
    export: z.enum(EXIT_RULES),
  }),
  /** Merge fields of e-mails and documents carry the mask, whoever makes them. */
  templates: z.boolean(),
});
export type MaskingInput = z.infer<typeof maskingInputSchema>;

/** A rule as it is stored, with the kind of field it was made for. */
export type StoredMaskRule = MaskRule & { type: MaskedType };
export interface MaskingSettings extends Omit<MaskingInput, "fields"> {
  fields: Readonly<Record<string, Readonly<Record<string, StoredMaskRule>>>>;
  revision: number;
}
export const NO_MASKING: MaskingSettings = {
  enabled: false,
  fields: {},
  exits: { thirdParty: "permission", api: "permission", export: "permission" },
  templates: true,
  revision: 0,
};

/** How one person meets a masked field on one way. */
export interface FieldMask {
  type: MaskedType;
  style: MaskStyle;
  count: number | null;
  /** The person may see the value: screens start with the mask and offer to lift it. */
  open: boolean;
  /** Outside the application a value of the right kind takes the place of the mask. */
  outside?: true;
}

const OUTSIDE_DATE = "1600-01-01";
const OUTSIDE_NUMBER = 101010101;
/** What stands for a masked value outside the application, where a date has to stay a date. */
export function substitute(type: MaskedType): FieldValue {
  switch (type) {
    case "date":
      return OUTSIDE_DATE;
    case "datetime":
      return `${OUTSIDE_DATE}T00:00:00.000Z`;
    case "integer":
    case "currency":
    case "double":
      return OUTSIDE_NUMBER;
    case "bigint":
      return String(OUTSIDE_NUMBER);
    default:
      return STAR;
  }
}

export const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || value === "";

/** The value as somebody sees it who may only see the mask. An empty field stays empty. */
export function maskValue(
  mask: Pick<FieldMask, "type" | "style" | "count" | "outside">,
  value: FieldValue,
): FieldValue {
  if (isBlank(value)) return value;
  if (mask.outside) return substitute(mask.type);
  if (typeof value !== "string" || !stylesOf(mask.type).includes(mask.style)) return FULL;
  const { style, count } = mask;
  if (style === "full") return FULL;
  if (style === "email_name" || style === "email_domain") {
    const at = value.lastIndexOf("@");
    if (at < 0) return FULL;
    return style === "email_name" ? SIDE + value.slice(at) : `${value.slice(0, at)}@${SIDE}`;
  }
  if (count === null) return FULL;
  // A value no longer than what is covered shows nothing, and not even how short it is.
  const letters = Array.from(value);
  return style === "first"
    ? stars(count) + letters.slice(count).join("")
    : letters.slice(0, Math.max(0, letters.length - count)).join("") + stars(count);
}

/**
 * Whether a value that somebody sends is a mask they were shown and not one they typed. A mask of
 * an older value counts as well: storing it would lose the value it stands for.
 */
export const looksMasked = (type: MaskedType, value: unknown): boolean => {
  if (isBlank(value)) return false;
  if (typeof value === "string" && (value.includes(stars(MIN_STARS)) || value === STAR))
    return true;
  const stand = String(substitute(type));
  // A time comes back in the time zone of the organization, whose old offset had odd seconds.
  if (type === "datetime")
    return Math.abs(Date.parse(String(value)) - Date.parse(stand)) < 86_400_000;
  // A number may come back as a text.
  return String(value) === stand;
};

/** The strictest of what several ways ask for: one inside another keeps to both. */
export function exitRule(
  exits: MaskingSettings["exits"],
  ways: Iterable<MaskExit>,
): ExitRule | undefined {
  let strictest = -1;
  for (const way of ways) strictest = Math.max(strictest, EXIT_RULES.indexOf(exits[way]));
  return EXIT_RULES[strictest];
}

const NEVER_MASKED = new Set([
  "id",
  "First_Name",
  "Last_Name",
  "Full_Name",
  "Created_Time",
  "Modified_Time",
  "Last_Activity_Time",
  "Exchange_Rate",
  "Tag",
]);
/** What the total of a document is made of; its lines and its total would tell the rest. */
const DOCUMENT_AMOUNTS = ["Discount", "Discount_Percentage", "Adjustment"];
/**
 * Dates that place an activity in the calendar, its reminders and the work queues, or a task in
 * the plan of a project. Without them it cannot be shown anywhere.
 */
const ENGINE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Quotes: DOCUMENT_AMOUNTS,
  Sales_Orders: DOCUMENT_AMOUNTS,
  Invoices: DOCUMENT_AMOUNTS,
  Purchase_Orders: DOCUMENT_AMOUNTS,
  Projects: ["Start_Date", "End_Date"],
  Project_Tasks: ["Start_Date", "Due_Date"],
  Events: ["Start_DateTime", "End_DateTime"],
  Tasks: ["Due_Date"],
  Calls: ["Call_Start_Time"],
  Appointments__s: ["Appointment_Start_Time", "Appointment_End_Time", "Duration"],
};

/**
 * Names stand for their records in links, titles, search results and messages, and values that the
 * system gives or works out follow from others: neither can be masked.
 */
export const isMaskable = (
  module: string,
  field: Pick<FieldDefinition, "apiName" | "dataType" | "readOnly"> &
    Partial<Pick<FieldDefinition, "formula" | "rollup" | "autoNumber">>,
  nameField?: string,
): field is typeof field & { dataType: MaskedType } =>
  (MASKED_TYPES as readonly string[]).includes(field.dataType) &&
  !field.readOnly &&
  !field.formula &&
  !field.rollup &&
  !field.autoNumber &&
  field.apiName !== nameField &&
  !NEVER_MASKED.has(field.apiName) &&
  !ENGINE_FIELDS[module]?.includes(field.apiName);

/**
 * What would tell the value of a masked field to somebody who only sees the mask, by module and
 * field: what the application works out from it, and the copies that the stage history keeps.
 */
export function tellingFields(module: string, field: string): readonly FieldPlace[] {
  const worked = Object.entries(systemCalculations(module)).flatMap(([name, { uses }]) =>
    uses.includes(field) ? [name] : [],
  );
  const copied = module === "Deals" ? [field, ...worked].filter((name) => COPIED.has(name)) : [];
  return [
    ...worked.map((name) => [module, name] as const),
    ...copied.map((name) => ["DealHistory", name] as const),
  ];
}
const COPIED: ReadonlySet<string> = new Set(STAGE_HISTORY_COLUMNS);

type FieldPlace = readonly [module: string, field: string];
/** Whether a copy of a masked value would be shown to people who only see the mask of it. */
export function copyTells(
  masked: MaskingSettings["fields"] | undefined,
  from: FieldPlace,
  to: FieldPlace,
): boolean {
  const source = masked?.[from[0]]?.[from[1]];
  if (!source) return false;
  const target = masked?.[to[0]]?.[to[1]];
  return !target?.profiles.every((id) => source.profiles.includes(id));
}

/** Who meets which fields hidden or masked, in every profile and not only in that of one person. */
export interface FieldRestrictions {
  masked: MaskingSettings["fields"] | undefined;
  /** Administrators see every field, so a field is never hidden from their profile. */
  hidden: readonly { module: string; field: string; profileId: string }[];
}

/** Whether a mask leaves nothing to read that the other one covers. */
function covers(mask: StoredMaskRule, other: StoredMaskRule): boolean {
  const styleOf = ({ type, style }: StoredMaskRule) =>
    stylesOf(type).includes(style) ? style : "full";
  const style = styleOf(mask);
  if (style === "full") return true;
  return style === styleOf(other) && (mask.count ?? 0) >= (other.count ?? 0);
}

/**
 * Whether a copy can be read no better than its source by anybody. A field that is hidden has to
 * be hidden there too, since a mask tells that there is a value. A masked one needs a mask that
 * covers as much: it also holds for templates, files and profiles that are made later.
 */
export function copyKeeps(
  { masked, hidden }: FieldRestrictions,
  from: FieldPlace,
  to: FieldPlace,
): boolean {
  const hiddenIn = ([module, field]: FieldPlace) =>
    new Set(
      hidden.flatMap((row) => (row.module === module && row.field === field ? row.profileId : [])),
    );
  const there = hiddenIn(to);
  if ([...hiddenIn(from)].some((profile) => !there.has(profile))) return false;
  const source = masked?.[from[0]]?.[from[1]];
  if (!source) return true;
  const target = masked?.[to[0]]?.[to[1]];
  return (
    target !== undefined &&
    covers(target, source) &&
    target.profiles.every((id) => source.profiles.includes(id) || there.has(id))
  );
}

/** Whether a value is a mask as screens show it. */
export const isMaskText = (value: unknown): value is string =>
  typeof value === "string" && value.includes(stars(MIN_STARS));

/** The kind of value a field takes, also for somebody who only sees a text with a mask. */
export const enteredField = <Field extends FieldDefinition>(field: Field): Field =>
  field.masked && field.masked.type !== field.dataType
    ? { ...field, dataType: field.masked.type }
    : field;

/** The value of a field as a screen shows it before its mask is lifted. */
export const coverValue = ({ masked }: Pick<FieldDefinition, "masked">, value: FieldValue) =>
  masked?.open
    ? maskValue(
        {
          type: masked.type as MaskedType,
          style: masked.style ?? "full",
          count: masked.count ?? null,
        },
        value,
      )
    : value;

/** Whether somebody only sees the mask of a field, so that nothing can be decided by it. */
export const isClosed = (field: Pick<FieldDefinition, "masked"> | undefined): boolean =>
  field?.masked?.open === false;
