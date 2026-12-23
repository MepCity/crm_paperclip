import { errorText, NotFoundError, ValidationError } from "../../errors";
import type { RecordAccessChecker } from "../access-policy";
import type { RecordData } from "../contract";
import { linkRelation, type RecordLinkService } from "../record-links";
import type { FixtureHistoryOperation } from "./history-write";
import { linkedIds, linkKey, type RecordLinks } from "./links";

interface Dependencies {
  userId: string;
  now: () => Date;
  links: { get(): RecordLinks; set(links: RecordLinks): void };
  record: (module: string, id: string) => RecordData;
  access: () => Promise<RecordAccessChecker | undefined>;
  assertModuleView: (access: RecordAccessChecker | undefined, module: string) => void;
  /** Readable rows of a module as the caller sees them. */
  rows: (module: string, search: string | undefined) => Promise<readonly RecordData[]>;
  /** The locks every other write of the record respects. */
  assertWritable: (module: string, record: RecordData) => void;
  assertUnlocked: (module: string, ids: readonly string[]) => Promise<void>;
  atomic: <T>(operation: FixtureHistoryOperation, write: () => T) => T | Promise<T>;
}

const MAX_PER_PAGE = 100;
const MAX_IDS = 500;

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
        { ids: [`Choose between 1 and ${MAX_IDS} records.`] },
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
  return {
    async list(module, id, related, { page = 1, perPage = 10, search } = {}) {
      relationOf(module, related);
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
      const access = await deps.access();
      deps.assertModuleView(access, module);
      access?.assert(module, deps.record(module, id).fields, "read");
      deps.assertModuleView(access, related);
      const ids = linkedIds(deps.links.get(), module, id, related);
      const rows = ids.length
        ? new Map((await deps.rows(related, search?.trim() || undefined)).map((r) => [r.id, r]))
        : new Map<string, RecordData>();
      const records = ids.flatMap((relatedId) => rows.get(relatedId) ?? []);
      const start = (page - 1) * perPage;
      return structuredClone({
        records: records.slice(start, start + perPage),
        total: records.length,
        page,
        perPage,
        moreRecords: start + perPage < records.length,
      });
    },
    async add(module, id, related, relatedIds) {
      const change = await pairs(module, id, related, relatedIds);
      return deps.atomic({ module, mechanism: "link" }, () => {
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
    },
    async remove(module, id, related, relatedIds) {
      const change = await pairs(module, id, related, relatedIds);
      await deps.atomic({ module, mechanism: "link" }, () => {
        change.assertChangeable();
        const next = new Map(deps.links.get());
        let removed = false;
        for (const pair of change.links) removed = next.delete(linkKey(pair)) || removed;
        // Already gone: somebody else removed it first, and the result is what was asked for.
        if (removed) deps.links.set(next);
      });
    },
  };
}
