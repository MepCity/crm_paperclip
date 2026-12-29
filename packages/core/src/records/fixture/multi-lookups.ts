import { errorText, NotFoundError, ValidationError } from "../../errors";
import type { RecordAccessChecker } from "../access-policy";
import type { FieldDefinition, FieldValue, RecordData, RecordInput, SortSpec } from "../contract";
import {
  isMultiLookup,
  type LinkedList,
  linkedListOf,
  linkedRefs,
  MAX_LINKED_RECORDS,
  storedLinks,
} from "../multi-lookup";
import type { RecordLinkPage, RecordLinkQuery } from "../record-links";
import { firstRecords, type NameKey } from "./query";

type Fields = Readonly<Record<string, FieldValue>>;
/** Whether a record is there, and not deleted or in the recycle bin. */
type Exists = (module: string, id: string) => boolean;

/** The fields without links to deleted records, as every reader sees them. */
export function withLiveLinks(
  definitions: readonly FieldDefinition[],
  fields: Fields,
  exists: Exists,
): Fields {
  const next: Record<string, FieldValue> = {};
  for (const { apiName } of definitions.filter(isMultiLookup)) {
    const refs = linkedRefs(fields[apiName]);
    if (refs.some((ref) => !exists(ref.module, ref.id)))
      next[apiName] = storedLinks(refs.filter((ref) => exists(ref.module, ref.id)));
  }
  return Object.keys(next).length ? { ...fields, ...next } : fields;
}

/**
 * The lists of an edit as they are stored. Somebody who saves a record cannot see its links to
 * records in the recycle bin, so those stay; and the same records in another order are no change.
 */
export function settledLinks(
  definitions: readonly FieldDefinition[],
  input: RecordInput,
  stored: Fields,
  exists: Exists,
  recoverable: Exists,
): RecordInput {
  const next: Record<string, FieldValue> = {};
  for (const { apiName } of definitions.filter(isMultiLookup)) {
    if (!Object.hasOwn(input, apiName)) continue;
    const before = linkedRefs(stored[apiName]);
    const sent = linkedRefs(input[apiName]);
    const ids = new Set(sent.map((ref) => ref.id));
    const seen = before.filter((ref) => exists(ref.module, ref.id));
    next[apiName] =
      seen.length === ids.size && seen.every((ref) => ids.has(ref.id))
        ? (stored[apiName] ?? null)
        : storedLinks([
            ...sent,
            ...before.filter(
              (ref) => !exists(ref.module, ref.id) && recoverable(ref.module, ref.id),
            ),
          ]);
  }
  return Object.keys(next).length ? { ...input, ...next } : input;
}

/** Links to merged-away records lead to the record that stays, and none to the record itself. */
export function relinked(
  value: FieldValue | undefined,
  module: string,
  removed: ReadonlySet<string>,
  masterId: string,
  ownId?: string,
): FieldValue {
  const refs = linkedRefs(value);
  if (!refs.some((ref) => ref.module === module && (removed.has(ref.id) || ref.id === ownId)))
    return value ?? null;
  return storedLinks(
    refs
      .map((ref) => (ref.module === module && removed.has(ref.id) ? { module, id: masterId } : ref))
      .filter((ref) => ref.module !== module || ref.id !== ownId),
  );
}

/**
 * Among the records of one module a link has a direction: whoever is somebody's manager cannot be
 * their subordinate as well, nor their own.
 */
export function assertOneDirection(
  field: FieldDefinition,
  module: string,
  id: string,
  added: readonly string[],
  record: (id: string) => RecordData | undefined,
): void {
  if (field.lookup?.module !== module) return;
  const refuse = (text: ReturnType<typeof errorText>) =>
    new ValidationError({ [field.apiName]: [text] });
  if (added.includes(id))
    throw refuse(errorText("linkedToItself", "A record cannot be linked to itself."));
  for (const other of added)
    if (linkedRefs(record(other)?.fields[field.apiName]).some((ref) => ref.id === id))
      throw refuse(
        errorText("linkedOtherWay", "These records are already linked the other way round."),
      );
}

interface Dependencies {
  fields: (module: string) => readonly FieldDefinition[];
  nameKey: (module: string) => NameKey | undefined;
  /** Whether stored values are in the same order as those the caller sees. */
  sortsAsStored: (
    module: string,
    field: string,
    access: RecordAccessChecker | undefined,
  ) => boolean;
  /** Modules the organization changed; only they can hold such a field. */
  modules: () => readonly string[];
  access: () => Promise<RecordAccessChecker | undefined>;
  assertModuleView: (access: RecordAccessChecker | undefined, module: string) => void;
  record: (module: string, id: string) => RecordData;
  /** Stored rows of a module that name a record in a field. */
  namedIn: (module: string, field: string, parent: string, id: string) => readonly RecordData[];
  readable: (module: string, record: RecordData) => boolean;
  search: (
    module: string,
    text: string | undefined,
  ) => ((record: RecordData) => boolean) | undefined;
  /** The record as the caller sees it. */
  shown: (module: string, record: RecordData) => RecordData;
  /** Writes a field of several records in one step. */
  write: (
    module: string,
    ids: readonly string[],
    field: FieldDefinition,
    change: (record: RecordData) => FieldValue,
  ) => Promise<void>;
}

const MAX_PER_PAGE = 100;

/** The related list that a multi-select lookup puts on the pages of the records it names. */
export function fixtureLinkedLists(deps: Dependencies) {
  const definition = (module: string, name: string, access: RecordAccessChecker | undefined) => {
    const list = linkedListOf(name);
    const field =
      list && deps.modules().includes(list.module)
        ? deps.fields(list.module).find((candidate) => candidate.apiName === list.field)
        : undefined;
    if (
      !list ||
      !field ||
      !isMultiLookup(field) ||
      field.lookup?.module !== module ||
      access?.hiddenFields(list.module).has(field.apiName)
    )
      throw new NotFoundError("Related list not found.");
    return { holder: list.module, field };
  };
  const change = async (
    module: string,
    id: string,
    name: string,
    relatedIds: readonly string[],
    next: (record: RecordData, field: FieldDefinition) => FieldValue | undefined,
  ) => {
    const access = await deps.access();
    deps.assertModuleView(access, module);
    const { holder, field } = definition(module, name, access);
    deps.assertModuleView(access, holder);
    const ids = [...new Set(relatedIds)];
    if (ids.length < 1 || ids.length > MAX_LINKED_RECORDS)
      throw new ValidationError(
        {
          ids: [
            errorText("linkRecordCount", `Choose between 1 and ${MAX_LINKED_RECORDS} records.`, {
              max: MAX_LINKED_RECORDS,
            }),
          ],
        },
        undefined,
        "limit",
      );
    // Reading comes first for both ends, so a refusal never tells that a hidden record exists.
    access?.assert(module, deps.record(module, id).fields, "read");
    for (const operation of ["read", "edit"] as const)
      for (const holderId of ids)
        access?.assert(holder, deps.record(holder, holderId).fields, operation);
    const changed = ids.filter(
      (holderId) => next(deps.record(holder, holderId), field) !== undefined,
    );
    if (changed.length)
      await deps.write(holder, changed, field, (record) => {
        deps.record(module, id);
        const value = next(record, field);
        return value === undefined ? (record.fields[field.apiName] ?? null) : value;
      });
    return changed.length;
  };
  const names = (record: RecordData, field: FieldDefinition, id: string) =>
    linkedRefs(record.fields[field.apiName]).some((ref) => ref.id === id);
  return {
    /** Every list of this kind that the caller may see on the pages of a module. */
    of(module: string, access: RecordAccessChecker | undefined): LinkedList[] {
      return deps.modules().flatMap((holder) =>
        access && !access.canView(holder)
          ? []
          : deps
              .fields(holder)
              .filter(
                (field) =>
                  isMultiLookup(field) &&
                  field.lookup?.module === module &&
                  !access?.hiddenFields(holder).has(field.apiName),
              )
              .map(({ apiName, relatedLabel, label }) => ({
                module: holder,
                field: apiName,
                label: relatedLabel ?? label,
              })),
      );
    },
    async list(
      module: string,
      id: string,
      name: string,
      { page = 1, perPage = 10, search, sort }: RecordLinkQuery = {},
    ): Promise<RecordLinkPage> {
      const access = await deps.access();
      deps.assertModuleView(access, module);
      access?.assert(module, deps.record(module, id).fields, "read");
      const { holder, field } = definition(module, name, access);
      deps.assertModuleView(access, holder);
      if (![page, perPage].every((n) => Number.isSafeInteger(n) && n > 0) || perPage > MAX_PER_PAGE)
        throw new ValidationError({
          page: [errorText("positivePaging", "Choose positive integer paging values.")],
        });
      if (sort) access?.assertCriteria(holder, undefined, sort);
      const found = deps.search(holder, search);
      const rows = deps
        .namedIn(holder, field.apiName, module, id)
        .filter((row) => deps.readable(holder, row) && (!found || found(row)));
      // The newest record first, like every list without an order of its own.
      const last = rows.length - (page - 1) * perPage;
      const show = (row: RecordData) => deps.shown(holder, row);
      const inOrder = (asked: SortSpec) => {
        const stored = deps.sortsAsStored(holder, asked.field, access);
        const first = firstRecords(
          stored ? rows : rows.map(show),
          asked,
          new Map(deps.fields(holder).map((one) => [one.apiName, one])),
          page * perPage,
          deps.nameKey(holder),
        ).slice((page - 1) * perPage);
        return stored ? first.map(show) : first;
      };
      const records = sort
        ? inOrder(sort)
        : rows
            .slice(Math.max(0, last - perPage), Math.max(0, last))
            .reverse()
            .map(show);
      return structuredClone({
        records,
        total: rows.length,
        page,
        perPage,
        moreRecords: last > perPage,
      });
    },
    add(module: string, id: string, name: string, relatedIds: readonly string[]): Promise<number> {
      return change(module, id, name, relatedIds, (record, field) => {
        if (names(record, field, id)) return undefined;
        const refs = linkedRefs(record.fields[field.apiName]);
        if (refs.length >= MAX_LINKED_RECORDS)
          throw new ValidationError({
            [field.apiName]: [
              errorText("linkLimit", `Choose at most ${MAX_LINKED_RECORDS} records.`, {
                max: String(MAX_LINKED_RECORDS),
              }),
            ],
          });
        return storedLinks([...refs, { module, id }]);
      });
    },
    async remove(module: string, id: string, name: string, relatedIds: readonly string[]) {
      await change(module, id, name, relatedIds, (record, field) => {
        if (!names(record, field, id)) return undefined;
        const refs = linkedRefs(record.fields[field.apiName]);
        return storedLinks(refs.filter((ref) => ref.id !== id));
      });
    },
  };
}
