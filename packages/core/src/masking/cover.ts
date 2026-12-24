import type { AccessSnapshot } from "../access/types";
import type {
  DuplicateGroup,
  FieldValue,
  ListResult,
  RecordData,
  SearchGroup,
} from "../records/contract";
import { coveringMasks, withMasks } from "./access";

type Covered = (module: string, record: RecordData) => RecordData;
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

/**
 * The records of a screen that offers to lift the masks: they also cover what its reader may see,
 * so that lifting one is a request of its own that the audit log knows about. The records are
 * found and sorted by their real values.
 */
export function coveredRecords<Service extends object>(
  service: Service,
  access: () => Promise<Pick<AccessSnapshot, "masks">>,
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
          const snapshot = await access();
          if (!snapshot.masks) return result;
          return answer(
            result as never,
            (module, record) => ({
              ...record,
              fields: withMasks(
                record.fields as Record<string, FieldValue>,
                coveringMasks(snapshot, module, true),
              ),
            }),
            String(args[0]),
          );
        });
      known.set(name, made);
      return made;
    },
  });
}
