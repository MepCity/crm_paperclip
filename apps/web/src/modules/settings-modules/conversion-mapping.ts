export const CONVERSION_TARGETS = ["Accounts", "Contacts", "Deals"] as const;
export type ConversionTargetModule = (typeof CONVERSION_TARGETS)[number];

export type MappedField = { apiName: string; label: string; custom: boolean };

export type ConversionTargetData = {
  module: ConversionTargetModule;
  /** The built-in mapping, as `targetField: leadField`. */
  defaults: Readonly<Record<string, string>>;
  /** What the organization changed; `null` leaves a target field empty. */
  custom: Readonly<Record<string, string | null>>;
  fields: MappedField[];
  /** Target fields that can hold each lead field's value. */
  fits: Readonly<Record<string, string[]>>;
};

/** `targetField: leadField` in force for one module. */
export type Pairs = Readonly<Record<string, string>>;

export function currentPairs({ defaults, custom, fields }: ConversionTargetData): Pairs {
  const known = new Set(fields.map((field) => field.apiName));
  return Object.fromEntries(
    Object.entries({ ...defaults, ...custom }).filter(
      (pair): pair is [string, string] => known.has(pair[0]) && Boolean(pair[1]),
    ),
  );
}

/** Copies a lead field to one target field; that target gives up the value it had before. */
export function withPair(pairs: Pairs, leadField: string, targetField: string): Pairs {
  const rest = Object.entries(pairs).filter(
    ([target, source]) => source !== leadField && target !== targetField,
  );
  return Object.fromEntries(targetField ? [...rest, [targetField, leadField]] : rest);
}

/** The difference from the built-in mapping, which is what gets stored. */
export function mappingChanges(
  { defaults, fields }: ConversionTargetData,
  pairs: Pairs,
): Record<string, string | null> {
  return Object.fromEntries(
    fields.flatMap(({ apiName }) => {
      const source = pairs[apiName] ?? null;
      return source === (defaults[apiName] ?? null) ? [] : [[apiName, source]];
    }),
  );
}
