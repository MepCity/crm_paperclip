import { randomUUID } from "node:crypto";
import { ACCESS_LEVELS, type AccessLevel, type AccessSnapshot } from "../../access/types";
import { ConflictError, errorText, ForbiddenError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { RecordAccessChecker } from "../access-policy";
import type { FieldDefinition, FieldValue, JsonObject, RecordData } from "../contract";
import type { HistoryEventKind } from "../history";
import {
  isShareableModule,
  type RecordShare,
  type RecordShareInput,
  type RecordSharingService,
  SHARE_KINDS,
  SHARE_LIMITS,
  type ShareEntry,
  type ShareMember,
  type ShareRefusal,
  type ShareView,
  shareKey,
} from "../record-shares";
import { attachmentParent } from "./attachments/hooks";
import type { FixtureModuleStore } from "./hooks";
import { minLevel } from "./link-caps";
import type { FixtureStore, RecordState } from "./store";

type Fields = Readonly<Record<string, FieldValue>>;
type Shares = RecordState["recordShares"];
/** Whom a share can name: the viewer of this service, or anybody else with a snapshot. */
type Viewer = Pick<AccessSnapshot, "userId" | "roleId" | "groupIds">;

/** Everybody may already change the records of the module, so sharing one has no use. */
export const isOpenModule = ({ defaults }: Pick<AccessSnapshot, "defaults">, module: string) =>
  defaults.get(module)?.startsWith("read_write") === true;

const maxOf = (a: AccessLevel, b: AccessLevel) =>
  ACCESS_LEVELS.indexOf(a) >= ACCESS_LEVELS.indexOf(b) ? a : b;

const names = ({ kind, id }: ShareEntry, { userId, roleId, groupIds }: Viewer): boolean =>
  kind === "everyone" ||
  (kind === "user" ? id === userId : kind === "role" ? id === roleId : groupIds?.has(id) === true);

/** What the shares of an organization give one member. */
interface ViewerShares {
  /** By `shareKey`. */
  direct: ReadonlyMap<string, AccessLevel>;
  /** Records shared together with their related records, and by whom. */
  parents: ReadonlyMap<string, readonly { level: AccessLevel; by: string }[]>;
}

function sharesFor(
  shares: Shares,
  viewer: Viewer & Pick<AccessSnapshot, "defaults">,
): ViewerShares {
  const direct = new Map<string, AccessLevel>();
  const parents = new Map<string, { level: AccessLevel; by: string }[]>();
  for (const [key, { entries }] of shares) {
    // Nobody could take back what such a share gives beyond the module.
    if (isOpenModule(viewer, key.slice(0, key.indexOf("/")))) continue;
    for (const entry of entries) {
      if (!names(entry, viewer)) continue;
      direct.set(key, maxOf(direct.get(key) ?? "none", entry.level));
      if (!entry.related) continue;
      const known = parents.get(key);
      if (known) known.push({ level: entry.level, by: entry.by });
      else parents.set(key, [{ level: entry.level, by: entry.by }]);
    }
  }
  return { direct, parents };
}

/** Lists that stay closed when a record is shared together with its related records. */
const CLOSED_LISTS: ReadonlySet<string> = new Set(["Products", "Campaigns", "Appointments__s"]);
/** The fields of a module that put its records into a related list of another record. */
export function relatedLinks(
  module: string,
  fields: readonly FieldDefinition[],
): readonly string[] {
  if (CLOSED_LISTS.has(module)) return [];
  return fields.flatMap(({ apiName, dataType }) =>
    (dataType === "lookup" || dataType === "multi_module_lookup") &&
    !(module === "Leads" && apiName.startsWith("Converted_"))
      ? [apiName]
      : [],
  );
}

/**
 * What a member gets from shared records, beyond what the rules of the organization give. It
 * follows the stored shares, so a share that is taken back ends at once.
 */
export function shareGrants(deps: {
  shares(): Shares;
  viewer: Viewer & Pick<AccessSnapshot, "defaults">;
  fields(module: string): readonly FieldDefinition[];
  /** False for a finished activity, which stays closed. */
  isOpen(module: string, fields: Fields): boolean;
  /** The most a link of the record gives, after who set it. */
  cap(module: string, fields: Fields, link: string): AccessLevel;
  /** What somebody who shared a record can do with another one by their own rights. */
  sharerLevel(userId: string, module: string, fields: Fields): AccessLevel;
}) {
  let known: { shares: Shares; mine: ViewerShares } | undefined;
  const mine = (): ViewerShares => {
    const shares = deps.shares();
    if (known?.shares !== shares) known = { shares, mine: sharesFor(shares, deps.viewer) };
    return known.mine;
  };
  const links = new Map<string, readonly string[]>();
  const linksOf = (module: string) => {
    const found = links.get(module) ?? relatedLinks(module, deps.fields(module));
    links.set(module, found);
    return found;
  };
  return {
    /** The people whose own rights limit what the viewer gets to see of related records. */
    sharers: (): string[] => [
      ...new Set([...mine().parents.values()].flatMap((all) => all.map(({ by }) => by))),
    ],
    level(module: string, fields: Fields): AccessLevel {
      const { direct, parents } = mine();
      if (!direct.size) return "none";
      let level =
        typeof fields.id === "string"
          ? (direct.get(shareKey(module, fields.id)) ?? "none")
          : "none";
      if (!parents.size || level === "read_write_delete") return level;
      for (const name of linksOf(module)) {
        const parent = attachmentParent(fields[name]);
        const given = parent && parents.get(shareKey(parent.module, parent.id));
        if (!given || !deps.isOpen(module, fields)) continue;
        for (const { level: most, by } of given)
          if (maxOf(level, most) !== level)
            level = maxOf(
              level,
              minLevel(
                minLevel(most, deps.cap(module, fields, name)),
                deps.sharerLevel(by, module, fields),
              ),
            );
      }
      return level;
    },
  };
}

/**
 * Whether a record belongs into one of the two lists of shared records of this member. An open
 * activity belongs there with a record it hangs on that was shared with its related records.
 */
export function shareViewTest(deps: {
  shares: Shares;
  view: ShareView;
  viewer: Viewer & Pick<AccessSnapshot, "defaults">;
  module: string;
  fields: readonly FieldDefinition[];
  isOpen(fields: Fields): boolean;
}): (record: Pick<RecordData, "id" | "fields">) => boolean {
  const { shares, view, viewer, module } = deps;
  const fits = (entry: ShareEntry) =>
    view === "shared-by-me"
      ? entry.by === viewer.userId
      : entry.by !== viewer.userId && names(entry, viewer);
  if (isShareableModule(module))
    return ({ id }) => shares.get(shareKey(module, id))?.entries.some(fits) === true;
  const links = relatedLinks(module, deps.fields);
  return ({ fields }) =>
    deps.isOpen(fields) &&
    links.some((name) => {
      const parent = attachmentParent(fields[name]);
      return (
        parent !== null &&
        parent !== undefined &&
        !isOpenModule(viewer, parent.module) &&
        shares
          .get(shareKey(parent.module, parent.id))
          ?.entries.some((entry) => entry.related && fits(entry)) === true
      );
    });
}

/** A change of what a record is shared with, for its timeline. */
export interface ShareChange {
  module: string;
  id: string;
  kind: Extract<HistoryEventKind, "record_shared" | "record_share_revoked">;
  payload: JsonObject;
}

const told = ({ kind, id, level, related }: ShareEntry): JsonObject => ({
  kind,
  id,
  level,
  related,
});
const same = (a: ShareEntry, b: ShareEntry | undefined) =>
  b !== undefined && a.level === b.level && a.related === b.related;

/** What a commit changed; a record that is gone for good takes its shares along untold. */
export function settleShares(
  state: Pick<FixtureStore, "modules" | "recordShares">,
  before: { modules: ReadonlyMap<string, FixtureModuleStore>; recordShares: Shares },
): ShareChange[] {
  const gone = [...state.recordShares.keys()].filter((key) => {
    const module = key.slice(0, key.indexOf("/"));
    const store = state.modules.get(module);
    const prior = before.modules.get(module);
    if (
      store &&
      prior?.deletedRecords === store.deletedRecords &&
      (prior === store || prior?.records.size === store.records.size)
    )
      return false;
    const id = key.slice(module.length + 1);
    return !store?.records.has(id) && !store?.deletedRecords?.has(id);
  });
  if (gone.length) {
    const kept = new Map(state.recordShares);
    for (const key of gone) kept.delete(key);
    state.recordShares = kept;
  }
  if (state.recordShares === before.recordShares) return [];
  const lost = new Set(gone);
  return [...new Set([...before.recordShares.keys(), ...state.recordShares.keys()])].flatMap(
    (key): ShareChange[] => {
      const was = before.recordShares.get(key);
      const now = state.recordShares.get(key);
      if (was === now || lost.has(key)) return [];
      const entry = (all: RecordShare | undefined, { kind, id }: ShareEntry) =>
        all?.entries.find((one) => one.kind === kind && one.id === id);
      const given = (now?.entries ?? []).filter((one) => !same(one, entry(was, one)));
      const taken = (was?.entries ?? []).filter((one) => !entry(now, one));
      if (!given.length && !taken.length) return [];
      const module = key.slice(0, key.indexOf("/"));
      return [
        {
          module,
          id: key.slice(module.length + 1),
          kind: now ? "record_shared" : "record_share_revoked",
          payload: { given: given.map(told), taken: taken.map(told) },
        },
      ];
    },
  );
}

/** Who the members, roles and groups of the organization are; without it nobody is refused. */
export type KnownSubjects = Readonly<
  Record<ShareMember["kind"], (() => Promise<readonly string[]>) | undefined>
>;

export function fixtureRecordSharing(deps: {
  ctx: OrgContext;
  system: boolean;
  now: () => Date;
  state: FixtureStore;
  record(module: string, id: string): RecordData;
  /** The viewer's rights; `own` leaves out what others shared with them. Absent for the system. */
  access(): Promise<
    { all: RecordAccessChecker; own: RecordAccessChecker; snapshot: AccessSnapshot } | undefined
  >;
  assertReadable(module: string, id: string): Promise<void>;
  known: KnownSubjects;
  atomic<T>(operation: { module: string; mechanism: string }, write: () => T): T | Promise<T>;
}): RecordSharingService & {
  refusal(module: string, id: string): Promise<ShareRefusal | null>;
} {
  const { state } = deps;
  const refusalOf = async (module: string, id: string): Promise<ShareRefusal | null> => {
    // In a team module its own profiles decide, and nothing else (ADR 0046).
    if (!isShareableModule(module) || state.made.get(module)?.team) return "module";
    const access = await deps.access();
    if (!access) return null;
    const { snapshot, own } = access;
    if (isOpenModule(snapshot, module)) return "open";
    if (!own.canView(module) || !own.tool("share", module)) return "permission";
    return own.level(module, deps.record(module, id).fields) === "read_write_delete"
      ? null
      : "level";
  };
  const assertShareable = async (module: string, id: string) => {
    deps.record(module, id);
    await deps.assertReadable(module, id);
    switch (await refusalOf(module, id)) {
      case "module":
        throw new ForbiddenError(
          errorText("shareModule", "Records of this module cannot be shared one by one."),
          "permission_denied",
        );
      case "open":
        throw new ForbiddenError(
          errorText(
            "shareOpen",
            "Everybody can already change the records of this module, so they are not shared one by one.",
          ),
          "permission_denied",
        );
      case "permission":
        throw new ForbiddenError(undefined, "permission_denied");
      case "level":
        throw new ForbiddenError(
          errorText("shareLevel", "Only those with full access of their own can share a record."),
          "permission_denied",
        );
    }
  };
  const assertCurrent = (share: RecordShare | undefined, revision: string | null) => {
    if ((share?.revision ?? null) !== revision)
      throw new ConflictError(
        errorText(
          "shareChanged",
          "Somebody else changed the sharing of this record in the meantime. Open it again.",
        ),
      );
  };
  /** Without repetitions; somebody who has left since the dialog was opened is refused. */
  const checked = async (members: readonly ShareMember[], before: RecordShare | undefined) => {
    const all = [...new Map(members.map((one) => [`${one.kind} ${one.id}`, one])).values()];
    const kept: ShareMember[] = [];
    for (const kind of SHARE_KINDS) {
      const chosen = all.filter((one) => one.kind === kind);
      const ids = deps.known[kind] && new Set(await deps.known[kind]());
      const live = ids ? chosen.filter(({ id }) => ids.has(id)) : chosen;
      const unknown = chosen.some(
        (one) =>
          !live.includes(one) &&
          !before?.entries.some(({ kind, id }) => kind === one.kind && id === one.id),
      );
      if (unknown)
        throw new ValidationError({
          members: [errorText("shareUnknown", "Share only with members, roles and groups.")],
        });
      if (live.length > SHARE_LIMITS[kind])
        throw new ValidationError({
          members: [
            errorText(
              "shareLimit",
              `A record can be shared with at most ${SHARE_LIMITS.user} users, ${SHARE_LIMITS.role} roles and ${SHARE_LIMITS.group} groups.`,
              { users: SHARE_LIMITS.user, roles: SHARE_LIMITS.role, groups: SHARE_LIMITS.group },
            ),
          ],
        });
      kept.push(...live);
    }
    return kept;
  };
  const wanted = async (
    input: RecordShareInput,
    before: RecordShare | undefined,
  ): Promise<Omit<ShareEntry, "by" | "at">[]> =>
    input.type === "public"
      ? [{ kind: "everyone", id: "", level: input.level, related: false }]
      : checked(input.members, before);
  const put = (module: string, id: string, share: RecordShare | undefined) => {
    const next = new Map(state.recordShares);
    if (share) next.set(shareKey(module, id), share);
    else next.delete(shareKey(module, id));
    state.recordShares = next;
  };
  return {
    refusal: refusalOf,
    async info(module, id) {
      deps.record(module, id);
      await deps.assertReadable(module, id);
      const refusal = await refusalOf(module, id);
      const share = state.recordShares.get(shareKey(module, id));
      const access = await deps.access();
      const { fields } = deps.record(module, id);
      return structuredClone({
        type: share?.type ?? null,
        ownerFixed:
          access?.all.level(module, fields) === "read_write" &&
          !access.own.mayHandOver(module, fields),
        refusal,
        share: refusal ? null : (share ?? null),
      });
    },
    async save(module, id, input) {
      await assertShareable(module, id);
      const key = shareKey(module, id);
      const members = await wanted(input, state.recordShares.get(key));
      return deps.atomic({ module, mechanism: "share" }, () => {
        deps.record(module, id);
        const before = state.recordShares.get(key);
        assertCurrent(before, input.revision);
        const at = deps.now().toISOString();
        const added: ShareMember[] = [];
        const entries = members.map((one): ShareEntry => {
          const old = before?.entries.find(({ kind, id }) => kind === one.kind && id === one.id);
          if (!old && one.kind !== "everyone") added.push(one as ShareMember);
          const next = { ...one, by: deps.ctx.userId, at } as ShareEntry;
          return old && same(next, old) ? old : next;
        });
        const share = entries.length
          ? { revision: randomUUID(), type: input.type, entries }
          : undefined;
        if (share || before) put(module, id, share);
        return structuredClone({ share: share ?? null, added });
      });
    },
    async revoke(module, id) {
      await assertShareable(module, id);
      await deps.atomic({ module, mechanism: "share" }, () => {
        deps.record(module, id);
        // Somebody else was faster; the result is what was asked for.
        if (state.recordShares.has(shareKey(module, id))) put(module, id, undefined);
      });
    },
    async leave(userId) {
      if (!deps.system) throw new ForbiddenError(undefined, "permission_denied");
      const isTheirs = ({ kind, id }: ShareEntry) => kind === "user" && id === userId;
      const first = [...state.recordShares].find(([, { entries }]) => entries.some(isTheirs))?.[0];
      if (!first) return;
      await deps.atomic({ module: first.slice(0, first.indexOf("/")), mechanism: "share" }, () => {
        const next = new Map(state.recordShares);
        for (const [key, share] of state.recordShares) {
          const entries = share.entries.filter((entry) => !isTheirs(entry));
          if (entries.length === share.entries.length) continue;
          if (entries.length) next.set(key, { ...share, revision: randomUUID(), entries });
          else next.delete(key);
        }
        state.recordShares = next;
      });
    },
  };
}
