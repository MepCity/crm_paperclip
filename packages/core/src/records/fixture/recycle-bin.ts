import { randomUUID } from "node:crypto";
import {
  errorText,
  ForbiddenError,
  NotFoundError,
  RecordLockedForApprovalError,
  ValidationError,
} from "../../errors";
import {
  addDays,
  DEFAULT_ORGANIZATION_TIME_ZONE,
  startOfZonedDay,
  zonedDateTimeToInstant,
} from "../../format";
import type { OrgContext } from "../../tenancy/types";
import { containsText } from "../../text";
import type { RecordAccessChecker } from "../access-policy";
import type { RecordData } from "../contract";
import { cascadeName } from "../delete-cascade";
import type {
  PurgedRecord,
  RecycleBinEntry,
  RecycleBinQuery,
  RecycleBinService,
} from "../recycle-bin";
import type { RecordSet } from "../write-observer";
import { attachmentParent } from "./attachments/hooks";
import { type CascadeRow, cascadeParents } from "./cascade";
import type { FixtureHistoryOperation } from "./history-write";
import type { FixtureModuleStore } from "./hooks";
import { purgeLinks, type RecordLinks } from "./links";
import type { FixtureModuleBundle } from "./registry";
import { assertUniqueFieldValues } from "./unique";
import { changedKeys } from "./versioned-map";

export interface DeletionManifest {
  entry: RecycleBinEntry;
  operationId: string;
  graph: readonly { module: string; id: string }[];
}
interface Dependencies {
  /** The links by which a document names the one it was made from; only one live one may. */
  sourceLinks?: readonly { module: string; field: string }[];
  picklistRelations?: Parameters<typeof cascadeParents>[3];
  userNames?: () => Promise<ReadonlyMap<string, string>>;
  /** The name of a record of which the reader sees only a part; undefined for the others. */
  partialName?: (module: string, id: string) => string | undefined;
  context: OrgContext;
  now: () => Date;
  modules: () => Map<string, FixtureModuleStore>;
  manifests: () => Map<string, DeletionManifest>;
  links: { get(): RecordLinks; set(links: RecordLinks): void };
  moduleStore: (module: string) => FixtureModuleStore;
  /** A copy for this write; the bin may be large and an undone import deletes one by one. */
  fork: <K, V>(map: Map<K, V>) => Map<K, V>;
  bundle: (module: string) => FixtureModuleBundle;
  atomic: <T>(operation: FixtureHistoryOperation, write: () => T) => T | Promise<T>;
  validate: (module: string, record: RecordData) => void;
  validateOwners: (records: readonly RecordData[]) => Promise<void>;
  /** Access decisions of ADR 0017 §7.3; `undefined` = system actor (legacy admin rule). */
  access?: () => Promise<RecordAccessChecker | undefined>;
  /** Runs a restore as one atomic write that the write observer hears about. */
  restoring: (
    operation: FixtureHistoryOperation,
    restored: readonly RecordSet[],
    write: () => void,
  ) => Promise<void>;
  /** Whether the record's delete or restore still waits for its approval request. */
  awaitsApproval: (recordId: string) => boolean;
}

/** Gives the deleted partition of a module its own copies, once per write. */
function stageDeleted({ moduleStore, fork }: Pick<Dependencies, "moduleStore" | "fork">) {
  const staged = new Set<string>();
  return (module: string) => {
    const store = moduleStore(module);
    if (!staged.has(module)) {
      staged.add(module);
      store.deletedRecords = fork(store.deletedRecords ?? new Map());
      store.deletedTagLinks = fork(store.deletedTagLinks ?? new Map());
      store.tagLinks = fork(store.tagLinks ?? new Map());
    }
    return store as typeof store &
      Required<Pick<typeof store, "deletedRecords" | "deletedTagLinks" | "tagLinks">>;
  };
}

/** The records that a write took out of the recycle bin of a module. */
export function leftBin(
  prior: Pick<FixtureModuleStore, "deletedRecords"> | undefined,
  current: Pick<FixtureModuleStore, "deletedRecords">,
): string[] {
  const [old, next] = [prior?.deletedRecords, current.deletedRecords];
  if (!old || old === next) return [];
  return [...(changedKeys(old, next) ?? old.keys())].filter((id) => old.has(id) && !next?.has(id));
}

/**
 * Moves the rows of each tree into the deleted partition; the manifest of a tree contains
 * references only and is named after its first row. Bytes of files stay until the purge.
 */
export function retainDeletions(
  deps: Pick<Dependencies, "manifests" | "moduleStore" | "fork" | "bundle" | "context" | "now">,
  trees: readonly (readonly CascadeRow[])[],
  operationId: string,
): void {
  const staged = stageDeleted(deps);
  const deletedAt = deps.now().toISOString();
  for (const tree of trees) {
    const root = tree[0];
    if (!root) continue;
    for (const { module, record } of tree) {
      const store = staged(module);
      store.records.delete(record.id);
      store.deletedRecords.set(record.id, record);
      const links = store.tagLinks.get(record.id);
      if (links?.size) store.deletedTagLinks.set(record.id, new Set(links));
      store.tagLinks.delete(record.id);
    }
    const entry: RecycleBinEntry = {
      id: randomUUID(),
      module: root.module,
      recordId: root.record.id,
      name: String(root.record.fields[deps.bundle(root.module).displayNameField] ?? ""),
      deletedBy: deps.context.userId,
      deletedAt,
      expiresAt: new Date(Date.parse(deletedAt) + 60 * 86_400_000).toISOString(),
    };
    const graph = tree.map(({ module, record }) => ({ module, id: record.id }));
    deps.manifests().set(entry.id, { entry, operationId, graph });
  }
}

/** The deletion a record left with, while it can still be restored. */
export function deletionOf(
  deps: Pick<Dependencies, "manifests" | "now">,
  module: string,
  id: string,
): RecycleBinEntry | undefined {
  for (const { entry, graph } of deps.manifests().values())
    if (
      Date.parse(entry.expiresAt) > deps.now().getTime() &&
      graph.some((ref) => ref.module === module && ref.id === id)
    )
      return entry;
}

/** Half-open interval of the chosen day, or minute, in the reader's time zone. */
function deletedOnRange(
  value: RecycleBinQuery["deletedOn"],
  timeZone: string,
): [number, number] | undefined {
  if (value === undefined) return undefined;
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    typeof value.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
    (value.time !== undefined &&
      (typeof value.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)))
  )
    throw new ValidationError({
      deletedOn: [
        errorText("recycleDateTime", "Choose a valid date (YYYY-MM-DD) and time (HH:mm)."),
      ],
    });
  const start =
    value.time === undefined
      ? startOfZonedDay(value.date, timeZone)
      : (zonedDateTimeToInstant(value.date, value.time, timeZone)?.getTime() ?? Number.NaN);
  if (!Number.isFinite(start))
    throw new ValidationError({
      deletedOn: [errorText("recycleDate", "Choose a valid calendar date (YYYY-MM-DD).")],
    });
  return [
    start,
    value.time === undefined ? startOfZonedDay(addDays(value.date, 1), timeZone) : start + 60_000,
  ];
}

export function fixtureRecycleBinService(deps: Dependencies): RecycleBinService {
  const { context: ctx, now, manifests, moduleStore, bundle, atomic } = deps;
  // `dataManagement` (or the legacy admin role without an access source), resolved per call.
  let manager = ctx.role === "admin";
  let checker: RecordAccessChecker | undefined;
  const refresh = async () => {
    checker = await deps.access?.();
    if (checker) manager = checker.admin("dataManagement");
  };
  /**
   * What was deleted in a team module is only for its people: everything for those who may delete
   * every record there, their own deletions for the others (ADR 0046).
   */
  const inReach = ({ entry, graph }: DeletionManifest): boolean => {
    if (!checker) return true;
    const root = graph[0];
    const row = root && deps.modules().get(root.module)?.deletedRecords?.get(root.id);
    const parent = ["Notes", "Attachments"].includes(entry.module)
      ? attachmentParent(row?.fields.Parent_Id)
      : undefined;
    const module = parent?.module ?? entry.module;
    if (!checker.isTeamModule(module)) return true;
    if (!checker.canView(module)) return false;
    return (
      entry.deletedBy === ctx.userId ||
      (row !== undefined &&
        module === entry.module &&
        checker.level(module, row.fields) === "read_write_delete")
    );
  };
  const visible = (manifest: DeletionManifest) =>
    (manager || manifest.entry.deletedBy === ctx.userId) &&
    inReach(manifest) &&
    Date.parse(manifest.entry.expiresAt) > now().getTime();
  const selection = (ids: readonly string[]) =>
    [...new Set(ids)].map((id) => {
      const manifest = manifests().get(id);
      if (!manifest || !visible(manifest))
        throw new NotFoundError(errorText("recycleEntryNotFound", "Recycle bin entry not found."));
      return manifest;
    });
  const admin = () => {
    if (!manager) throw new ForbiddenError(undefined, "permission_denied");
  };
  const purge = async (
    choose: () => readonly DeletionManifest[],
  ): Promise<readonly PurgedRecord[]> => {
    admin();
    const [first] = choose();
    if (!first) return [];
    return atomic({ module: first.entry.module, mechanism: "purge" }, () => {
      // Others may have restored or deleted records while this write waited for its turn.
      const selected = choose();
      const purged: PurgedRecord[] = [];
      const files: RecordData[] = [];
      const staged = stageDeleted(deps);
      for (const manifest of selected) {
        for (const ref of manifest.graph) {
          const store = staged(ref.module);
          const row = store.deletedRecords.get(ref.id);
          if (row)
            purged.push({
              module: ref.module,
              recordId: ref.id,
              name: String(row.fields[bundle(ref.module).displayNameField] ?? ""),
            });
          if (ref.module === "Attachments" && row?.fields.$type === "file") files.push(row);
          store.deletedRecords.delete(ref.id);
          store.deletedTagLinks.delete(ref.id);
        }
        manifests().delete(manifest.entry.id);
      }
      deps.links.set(
        purgeLinks(
          deps.links.get(),
          selected.flatMap((manifest) => manifest.graph),
        ),
      );
      const attachments = moduleStore("Attachments");
      const referenced = new Set(
        [...attachments.records.values(), ...(attachments.deletedRecords?.values() ?? [])].map(
          (row) => row.fields.$storage_key,
        ),
      );
      attachments.attachmentCleanupIntents = [
        ...(attachments.attachmentCleanupIntents ?? []),
        ...files
          .filter(
            (row) => row.fields.$storage_key == null || !referenced.has(row.fields.$storage_key),
          )
          .map((row) => ({
            attachmentId: row.id,
            storageKey:
              typeof row.fields.$storage_key === "string" ? row.fields.$storage_key : null,
          })),
      ];
      return purged;
    });
  };
  return {
    async list(query = {}) {
      await refresh();
      if (query.module !== undefined) bundle(query.module);
      const page = query.page ?? 1;
      const perPage = query.perPage ?? 30;
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(perPage) || perPage < 1)
        throw new ValidationError({
          page: [errorText("positivePaging", "Choose positive integer paging values.")],
        });
      if (
        (query.name !== undefined && typeof query.name !== "string") ||
        (query.deletedBy !== undefined && typeof query.deletedBy !== "string") ||
        (query.deletedByContains !== undefined && typeof query.deletedByContains !== "string")
      )
        throw new ValidationError({
          query: [errorText("validSearchValues", "Choose valid search values.")],
        });
      const related = (id: string) =>
        manifests()
          .get(id)
          ?.graph.slice(1)
          .filter((ref) => cascadeName(ref.module) !== null).length ?? 0;
      const range = deletedOnRange(query.deletedOn, ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE);
      const actorContains = query.deletedByContains;
      const names = (await deps.userNames?.()) ?? new Map<string, string>();
      const nameOf = (userId: string) => names.get(userId);
      const entries = [...manifests().values()]
        .filter(visible)
        .map(({ entry }) => ({
          ...entry,
          name: deps.partialName?.(entry.module, entry.recordId) ?? entry.name,
        }))
        .filter(
          (entry) =>
            (!query.module || entry.module === query.module) &&
            (!query.name || containsText(entry.name, query.name)) &&
            (!query.deletedBy || entry.deletedBy === query.deletedBy) &&
            (actorContains === undefined ||
              containsText(nameOf(entry.deletedBy) ?? entry.deletedBy, actorContains)) &&
            (!range ||
              (Date.parse(entry.deletedAt) >= range[0] && Date.parse(entry.deletedAt) < range[1])),
        )
        .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.id.localeCompare(b.id));
      return structuredClone({
        entries: entries.slice((page - 1) * perPage, page * perPage).map((entry) => {
          const deletedByName = nameOf(entry.deletedBy);
          const relatedCount = related(entry.id);
          return {
            ...entry,
            ...(deletedByName === undefined ? {} : { deletedByName }),
            ...(relatedCount ? { relatedCount } : {}),
          };
        }),
        total: entries.length,
      });
    },
    async restore(ids) {
      await refresh();
      const selected = selection(ids);
      // ADR 0017 §7.3: `delete` on the original module (the bin lists only own deletions otherwise).
      if (checker)
        for (const manifest of selected)
          if (!manager && !checker.can(manifest.entry.module, "delete"))
            throw new ForbiddenError(undefined, "permission_denied");
      if (!selected.length) return;
      await deps.validateOwners(
        selected.flatMap((manifest) =>
          manifest.graph.map((ref) => {
            const record = deps.modules().get(ref.module)?.deletedRecords?.get(ref.id);
            if (!record)
              throw new NotFoundError(
                errorText("recycleEntryNotFound", "Recycle bin entry not found."),
              );
            return record;
          }),
        ),
      );
      // Membership resolution can yield. Re-resolve visibility, expiry and graph at commit.
      const current = selection(ids);
      const restoredIds = new Map<string, string[]>();
      for (const manifest of current)
        for (const ref of manifest.graph) {
          const ids = restoredIds.get(ref.module);
          if (ids) ids.push(ref.id);
          else restoredIds.set(ref.module, [ref.id]);
        }
      /** The name of a field for the refusal, unless it is hidden from the person. */
      const seen = (module: string, name: string) =>
        checker?.absentFields(module).has(name) ? "id" : name;
      const operation = { module: current[0]?.entry.module ?? "", mechanism: "restore" };
      const sets = [...restoredIds].map(([module, ids]) => ({ module, ids }));
      await deps.restoring(operation, sets, () => {
        const restored: { module: string; record: RecordData }[] = [];
        const deletedIn = new Map<RecordData, string>();
        for (const manifest of current) {
          for (const ref of manifest.graph) {
            if (deps.awaitsApproval(ref.id)) throw new RecordLockedForApprovalError();
            const store = moduleStore(ref.module);
            const record = store.deletedRecords?.get(ref.id);
            if (!record || store.records.has(ref.id))
              throw new ValidationError({
                id: [errorText("cannotRestoreRecord", "The record cannot be restored.")],
              });
            store.records.set(ref.id, record);
            restored.push({ module: ref.module, record });
            deletedIn.set(record, manifest.operationId);
          }
        }
        // Stage every selected root first so dependent selected parents are available.
        for (const { module, record } of restored) {
          // Only a record that would have gone with its parent has to wait for it; any other link
          // to a deleted record stays and shows again when that record returns.
          for (const parent of cascadeParents(
            module,
            record,
            deps.modules().keys(),
            deps.picklistRelations,
          )) {
            const target = deps.modules().get(parent.module);
            if (target?.deletedRecords?.has(parent.id) && !target.records.has(parent.id))
              throw new ValidationError({
                [seen(module, parent.field)]: [
                  errorText("restoreParentFirst", "Restore the parent record first."),
                ],
              });
          }
          deps.validate(module, record);
        }
        for (const module of new Set(restored.map((row) => row.module))) {
          const store = moduleStore(module);
          for (const field of bundle(module).metadata.fields.filter((field) => field.unique)) {
            try {
              assertUniqueFieldValues([field], store.records.values());
            } catch {
              throw new ValidationError({
                [seen(module, field.apiName)]: [
                  errorText("uniqueValue", "This value is already in use."),
                ],
              });
            }
          }
          // The rule of a conversion: a document has one live document made from it. Only what comes
          // back is asked, so links made by hand between live documents stop nobody here, and those
          // that were deleted together were live together before.
          for (const { field } of deps.sourceLinks?.filter((link) => link.module === module) ??
            []) {
            /** By source: the deletions its documents come back from; undefined for a live one. */
            const origins = new Map<string, Set<string | undefined>>();
            for (const record of store.records.values()) {
              const source = attachmentParent(record.fields[field])?.id;
              if (!source) continue;
              const known = origins.get(source) ?? new Set();
              origins.set(source, known.add(deletedIn.get(record)));
            }
            const again = [...origins.values()].some((from) => from.size > 1);
            if (again)
              throw new ValidationError({
                [seen(module, field)]: [
                  errorText(
                    "sourceConvertedAgain",
                    "Only one document made from the same record can be in use. After this restore there would be more than one.",
                  ),
                ],
              });
          }
          // Relationship pairs have an additional invariant beyond metadata uniqueness.
          if (module === "Contact_Roles" || module === "Campaign_Members") {
            const keys = new Set<string>();
            const fields =
              module === "Contact_Roles" ? ["Deal", "Contact"] : ["Campaign", "Lead", "Contact"];
            for (const record of store.records.values()) {
              const key = JSON.stringify(
                fields.map((field) => attachmentParent(record.fields[field])?.id ?? null),
              );
              if (keys.has(key))
                throw new ValidationError({
                  [fields[0] ?? "id"]: [
                    errorText("relationshipExists", "This relationship already exists."),
                  ],
                });
              keys.add(key);
            }
          }
        }
        const staged = stageDeleted(deps);
        for (const { module, record } of restored) {
          const store = staged(module);
          store.deletedRecords.delete(record.id);
          const tags = store.deletedTagLinks.get(record.id);
          if (tags?.size) store.tagLinks.set(record.id, new Set(tags));
          store.deletedTagLinks.delete(record.id);
        }
        for (const manifest of current) manifests().delete(manifest.entry.id);
      });
    },
    async purge(ids) {
      await refresh();
      return purge(() => selection(ids));
    },
    async empty() {
      await refresh();
      return purge(() => [...manifests().values()].filter(visible));
    },
  };
}
