import type { ScriptSight } from "./frame";

/** What the compliance settings keep from the scripts of a page (ADR 0042). */
export interface KeptBack {
  fields: readonly string[];
  /** Records whose processing is stopped. */
  records: readonly string[];
}

const without = (values: object, names: ReadonlySet<string>) =>
  Object.fromEntries(Object.entries(values).filter(([name]) => !names.has(name)));

/** What a script may be told of its page and of the event; null when it must not run at all. */
export function told(
  sight: ScriptSight,
  detail: object | undefined,
  kept: KeptBack,
): { sight: ScriptSight; detail: object | undefined } | null {
  if (!kept.fields.length && !kept.records.length) return { sight, detail };
  const { info } = sight;
  if (typeof info.recordId === "string" && kept.records.includes(info.recordId)) return null;
  const fields = new Set(kept.fields);
  const { field, changes } = (detail ?? {}) as { field?: string; changes?: object };
  if (field !== undefined && fields.has(field)) return null;
  return {
    sight: {
      ...sight,
      fields: without(sight.fields, fields) as ScriptSight["fields"],
      info: Array.isArray(info.records)
        ? {
            ...info,
            records: (info.records as { id: string }[])
              .filter(({ id }) => !kept.records.includes(id))
              .map((record) => without(record, fields)),
          }
        : info,
    },
    detail: changes ? { ...detail, changes: without(changes, fields) } : detail,
  };
}
