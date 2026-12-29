/** Text of a JSON value that does not depend on object key order, which jsonb does not keep. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}

/** The same for two stored values of a field; only a checkbox holds `false`, or nothing for it. */
export const sameStored = (a: unknown, b: unknown): boolean => sameValue(a ?? false, b ?? false);

export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || canonicalJson(a) === canonicalJson(b);
}
