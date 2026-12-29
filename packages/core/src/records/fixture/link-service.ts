import { errorText, isAppError, NotFoundError, ValidationError } from "../../errors";
import type { RecordAccessChecker } from "../access-policy";
import type { FieldDefinition, ModuleRecordReference, RecordData } from "../contract";
import {
  type ConnectedRecord,
  isConnectedModule,
  linkRelation,
  type RecordLinkService,
} from "../record-links";
import type { FixtureHistoryOperation } from "./history-write";
import { connectionsOf, linkedIds, linkKey, type RecordLink, type RecordLinks } from "./links";
import { type NameKey, sortRecords } from "./query";

interface Dependencies {
  userId: string;
  now: () => Date;
  links: { get(): RecordLinks; set(links: RecordLinks): void };
  record: (module: string, id: string) => RecordData;
  /** The field that names the records of a module. */
  nameField: (module: string) => string;
  access: () => Promise<RecordAccessChecker | undefined>;
  assertModuleView: (access: RecordAccessChecker | undefined, module: string) => void;
  /** Readable rows of a module as the caller sees them. */
  rows: (module: string, search: string | undefined) => Promise<readonly RecordData[]>;
  fields: (module: string) => readonly FieldDefinition[];
  nameKey: (module: string) => NameKey | undefined;
  /** The locks every other write of the record respects. */
  assertWritable: (module: string, record: RecordData) => void;
  assertUnlocked: (module: string, ids: readonly string[]) => Promise<void>;
  atomic: <T>(operation: FixtureHistoryOperation, write: () => T) => T | Promise<T>;
}

const MAX_PER_PAGE = 100;
const MAX_IDS = 500;

const checkPaging = (page: number, perPage: number) => {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(perPage) ||
    perPage < 1 ||
    perPage > MAX_PER_PAGE
  )
    throw new ValidationError({
      page: [errorText("positivePaging", "Choose positive integer paging values.")],
    });
};

export function fixtureLinkService(deps: Dependencies): RecordLinkService {
  const relationOf = (module: string, related: string) => {
    const relation = linkRelation(module, related);
    if (!relation) throw new NotFoundError("Related list not found.");
    return relation;
  };
  /** Checks a change of the pairs and returns them; nothing has been written yet. */
  const pairs = async (
    module: string,
    id: string,
    related: string,
    relatedIds: readonly string[],
  ) => {
    const relation = relationOf(module, related);
    const ids = [...new Set(relatedIds)];
    if (ids.length < 1 || ids.length > MAX_IDS)
      throw new ValidationError(
        {
          ids: [
            errorText("linkRecordCount", `Choose between 1 and ${MAX_IDS} records.`, {
              max: MAX_IDS,
            }),
          ],
        },
        undefined,
        "limit",
      );
    const own = relation.holder === module;
    const access = await deps.access();
    deps.assertModuleView(access, module);
    deps.assertModuleView(access, related);
    // Reading comes first for both ends, so a refusal never tells that a hidden record exists.
    access?.assert(module, deps.record(module, id).fields, "read");
    for (const relatedId of ids)
      access?.assert(related, deps.record(related, relatedId).fields, "read");
    const holders = own ? [id] : ids;
    for (const holderId of holders)
      access?.assert(relation.holder, deps.record(relation.holder, holderId).fields, "edit");
    const assertChangeable = () => {
      for (const holderId of holders)
        deps.assertWritable(relation.holder, deps.record(relation.holder, holderId));
      if (own) for (const itemId of ids) deps.record(relation.item, itemId);
      else deps.record(relation.item, id);
    };
    assertChangeable();
    await deps.assertUnlocked(relation.holder, holders);
    return {
      assertChangeable,
      links: ids.map((relatedId) => ({
        holder: { module: relation.holder, id: own ? id : relatedId },
        item: { module: relation.item, id: own ? relatedId : id },
      })),
    };
  };
  const connectable = (...modules: readonly string[]) => {
    if (!modules.every(isConnectedModule)) throw new NotFoundError("Related list not found.");
  };
  /** Checks a change of a record's connections; nothing has been written yet. */
  const connection = async (
    module: string,
    id: string,
    others: readonly ModuleRecordReference[],
  ) => {
    connectable(module, ...others.map((other) => other.module));
    if (others.length < 1 || others.length > MAX_IDS)
      throw new ValidationError(
        {
          ids: [
            errorText("linkRecordCount", `Choose between 1 and ${MAX_IDS} records.`, {
              max: MAX_IDS,
            }),
          ],
        },
        undefined,
        "limit",
      );
    if (others.some((other) => other.module === module && other.id === id))
      throw new ValidationError({
        ids: [errorText("selfConnection", "A record cannot be connected to itself.")],
      });
    const access = await deps.access();
    deps.assertModuleView(access, module);
    for (const other of others) deps.assertModuleView(access, other.module);
    access?.assert(module, deps.record(module, id).fields, "read");
    for (const other of others)
      access?.assert(other.module, deps.record(other.module, other.id).fields, "read");
    access?.assert(module, deps.record(module, id).fields, "edit");
    const assertChangeable = () => {
      deps.assertWritable(module, deps.record(module, id));
      for (const other of others) deps.record(other.module, other.id);
    };
    assertChangeable();
    await deps.assertUnlocked(module, [id]);
    return {
      assertChangeable,
      links: others.map(
        (other): Pick<RecordLink, "holder" | "item" | "connected"> => ({
          holder: { module, id },
          item: { module: other.module, id: other.id },
          connected: true,
        }),
      ),
    };
  };
  const put = (module: string, change: Awaited<ReturnType<typeof pairs | typeof connection>>) =>
    deps.atomic({ module, mechanism: "link" }, () => {
      // Again without yielding: a record may have been deleted or locked meanwhile.
      change.assertChangeable();
      const next = new Map(deps.links.get());
      const before = next.size;
      const createdTime = deps.now().toISOString();
      for (const pair of change.links)
        if (!next.has(linkKey(pair)))
          next.set(linkKey(pair), { ...pair, createdBy: deps.userId, createdTime });
      if (next.size > before) deps.links.set(next);
      return next.size - before;
    });
  const drop = async (
    module: string,
    change: Awaited<ReturnType<typeof pairs | typeof connection>>,
  ) => {
    await deps.atomic({ module, mechanism: "link" }, () => {
      change.assertChangeable();
      const next = new Map(deps.links.get());
      let removed = false;
      for (const pair of change.links) removed = next.delete(linkKey(pair)) || removed;
      // Already gone: somebody else removed it first, and the result is what was asked for.
      if (removed) deps.links.set(next);
    });
  };
  return {
    async connections(module, id, { page = 1, perPage = 10 } = {}, also = []) {
      connectable(module);
      checkPaging(page, perPage);
      const access = await deps.access();
      deps.assertModuleView(access, module);
      access?.assert(module, deps.record(module, id).fields, "read");
      const seen = new Set<string>();
      const records = [
        ...connectionsOf(deps.links.get(), module, id).map((ref) => ({ ...ref, workflow: null })),
        ...also,
      ].flatMap((ref): ConnectedRecord[] => {
        const key = `${ref.module}:${ref.id}`;
        if (seen.has(key) || (access && !access.canView(ref.module))) return [];
        const stored = existing(() => deps.record(ref.module, ref.id));
        if (!stored || access?.visible(ref.module, stored.fields) === false) return [];
        seen.add(key);
        const { fields } = access ? access.project(ref.module, stored) : stored;
        const name = fields[deps.nameField(ref.module)];
        return [
          {
            module: ref.module,
            id: ref.id,
            name: typeof name === "string" && name ? name : ref.id,
            ownerId: typeof fields.Owner === "string" ? fields.Owner : null,
            connectedTime: ref.connectedTime,
            workflow: ref.workflow,
          },
        ];
      });
      records.sort((a, b) => b.connectedTime.localeCompare(a.connectedTime));
      const start = (page - 1) * perPage;
      return {
        records: records.slice(start, start + perPage),
        total: records.length,
        page,
        perPage,
        moreRecords: start + perPage < records.length,
      };
    },
    async connect(module, id, others) {
      return put(module, await connection(module, id, others));
    },
    async disconnect(module, id, other) {
      await drop(module, await connection(module, id, [other]));
    },
    async list(module, id, related, { page = 1, perPage = 10, search, sort } = {}) {
      relationOf(module, related);
      checkPaging(page, perPage);
      const access = await deps.access();
      deps.assertModuleView(access, module);
      access?.assert(module, deps.record(module, id).fields, "read");
      deps.assertModuleView(access, related);
      if (sort) access?.assertCriteria(related, undefined, sort);
      const ids = linkedIds(deps.links.get(), module, id, related);
      const rows = ids.length
        ? new Map((await deps.rows(related, search?.trim() || undefined)).map((r) => [r.id, r]))
        : new Map<string, RecordData>();
      const found = ids.flatMap((relatedId) => rows.get(relatedId) ?? []);
      const start = (page - 1) * perPage;
      const records = sort
        ? sortRecords(
            found,
            sort,
            new Map(deps.fields(related).map((field) => [field.apiName, field])),
            deps.nameKey(related),
          )
        : found;
      return structuredClone({
        records: records.slice(start, start + perPage),
        total: records.length,
        page,
        perPage,
        moreRecords: start + perPage < records.length,
      });
    },
    async add(module, id, related, relatedIds) {
      return put(module, await pairs(module, id, related, relatedIds));
    },
    async remove(module, id, related, relatedIds) {
      await drop(module, await pairs(module, id, related, relatedIds));
    },
  };
}

/** Undefined for a record that is deleted or gone. */
function existing(read: () => RecordData): RecordData | undefined {
  try {
    return read();
  } catch (error) {
    if (isAppError(error) && error.code === "not_found") return undefined;
    throw error;
  }
}
