import type { DuplicateGroup, ListResult, RecordData, SearchGroup } from "./contract";

export type Covered = (module: string, record: RecordData) => RecordData;
/** Where the records are in the answer of each method that hands some out. */
const ANSWERS: Readonly<
  Record<string, (answer: never, cover: Covered, module: string) => unknown>
> = {
  get: (record: RecordData, cover, module) => cover(module, record),
  create: (record: RecordData, cover, module) => cover(module, record),
  update: (record: RecordData, cover, module) => cover(module, record),
  merge: (record: RecordData, cover, module) => cover(module, record),
  list: (page: ListResult, cover, module) => ({
    ...page,
    records: page.records.map((record) => cover(module, record)),
  }),
  // Covered one by one as the reader goes on, so a change that looks ahead does not see them.
  scan: (records: Iterable<RecordData | null>, cover, module) => ({
    *[Symbol.iterator]() {
      for (const record of records) yield record && cover(module, record);
    },
  }),
  search: (groups: readonly SearchGroup[], cover) =>
    groups.map((group) => ({
      ...group,
      records: group.records.map((record) => cover(group.module, record)),
    })),
  findDuplicateGroups: (groups: readonly DuplicateGroup[], cover, module) =>
    groups.map((group) => ({
      ...group,
      records: group.records.map((record) => cover(module, record)),
    })),
};

/** Passes every answer of `service` that holds records through `change`. */
export function answersWith<Service extends object>(
  service: Service,
  change: (answer: (cover: Covered) => unknown) => Promise<unknown>,
): Service {
  const known = new Map<PropertyKey, unknown>();
  return new Proxy(service, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name, target);
      const answer =
        typeof name === "string" && Object.hasOwn(ANSWERS, name) ? ANSWERS[name] : undefined;
      if (typeof value !== "function" || !answer) return value;
      const made =
        known.get(name) ??
        (async (...args: unknown[]) => {
          const result: unknown = await value.apply(target, args);
          return change((cover) => answer(result as never, cover, String(args[0])));
        });
      known.set(name, made);
      return made;
    },
  });
}
