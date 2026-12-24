import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { loadClosedApps } from "../apps/store";
import { NotFoundError } from "../errors";
import { maskedAccess } from "../masking/access";
import { maskingHere, sandboxMasking } from "../masking/store";
import type { OrgContext, Transaction } from "../tenancy/types";
import { parseStoredPermissions } from "./catalogue";
import { buildAccessSnapshot } from "./evaluate";
import { type HierarchySettings, ROLE_HIERARCHY } from "./hierarchy";
import { loadTeamModules } from "./team-modules";
import type {
  AccessData,
  AccessMemberRow,
  AccessRoleRow,
  AccessSnapshot,
  AccessTerritoryRow,
  DefaultAccess,
  GroupMemberKind,
  ProfileKind,
  SharingLevel,
  StoredFieldAccess,
  SubjectKind,
} from "./types";

export const SNAPSHOT_CACHE_MAX = 2000;
export const SNAPSHOT_CACHE_TTL_MS = 10 * 60 * 1000;

type Entry = { snapshot: AccessSnapshot; expiresAt: number };

/** Small in-process LRU keyed by (orgId, userId, version) with a TTL backstop (ADR 0017 §5). */
export class SnapshotCache {
  private readonly entries = new Map<string, Entry>();
  constructor(
    private readonly max = SNAPSHOT_CACHE_MAX,
    private readonly ttlMs = SNAPSHOT_CACHE_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  static key(orgId: string, userId: string, version: number): string {
    return `${orgId}:${userId}:${version}`;
  }

  get(orgId: string, userId: string, version: number): AccessSnapshot | undefined {
    const key = SnapshotCache.key(orgId, userId, version);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.snapshot;
  }

  set(snapshot: AccessSnapshot): void {
    const key = SnapshotCache.key(snapshot.orgId, snapshot.userId, snapshot.version);
    this.entries.delete(key);
    this.entries.set(key, { snapshot, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

export const snapshotCache = new SnapshotCache();

/** The territories of an organization that uses them (ADR 0040), from its record store. */
export async function loadTerritories(
  tx: Transaction,
  orgId: string,
): Promise<(AccessTerritoryRow & { name: string })[]> {
  const result = await tx.execute(
    sql`SELECT t.entry_key AS id, t.data->>'name' AS name, t.data->>'parentId' AS parent_id,
          t.data->>'managerId' AS manager_id, t.data->'memberIds' AS member_ids,
          t.data->>'permission' AS permission
        FROM record_store_entries t
        WHERE t.organization_id = ${orgId} AND t.kind = 'territory' AND EXISTS (
          SELECT 1 FROM record_store_entries s
          WHERE s.organization_id = ${orgId} AND s.kind = 'territory_settings'
            AND s.entry_key = 'settings' AND s.data->'active' = 'true'::jsonb)
        ORDER BY t.created_revision, t.created_ordinal, t.entry_key`,
  );
  return (result as unknown as { rows: Record<string, unknown>[] }).rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    parentId: row.parent_id === null ? null : String(row.parent_id),
    managerId: row.manager_id === null ? null : String(row.manager_id),
    memberIds: (row.member_ids as string[] | null) ?? [],
    permission: row.permission === "read_write_delete" ? "read_write_delete" : "read",
  }));
}

/** The roles and members of an organization and the hierarchy it chose: all of `peopleTree`. */
export async function loadPeople(
  tx: Transaction,
  orgId: string,
): Promise<{ hierarchy: HierarchySettings; roles: AccessRoleRow[]; members: AccessMemberRow[] }> {
  const [organization] = await tx
    .select({
      kind: schema.organizations.peopleHierarchy,
      unmanaged: schema.organizations.unmanagedPeople,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  const roles = await tx
    .select({
      id: schema.accessRoles.id,
      name: schema.accessRoles.name,
      parentRoleId: schema.accessRoles.parentRoleId,
      shareWithPeers: schema.accessRoles.shareWithPeers,
    })
    .from(schema.accessRoles)
    .where(eq(schema.accessRoles.organizationId, orgId));
  const members = await tx
    .select({
      userId: schema.memberAccess.userId,
      roleId: schema.memberAccess.roleId,
      profileId: schema.memberAccess.profileId,
      reportsTo: schema.memberAccess.reportsTo,
    })
    .from(schema.memberAccess)
    .where(eq(schema.memberAccess.organizationId, orgId));
  return { hierarchy: organization ?? ROLE_HIERARCHY, roles, members };
}

/** The version of the access settings now; every change of them counts it up. */
export async function readAccessVersion(tx: Transaction, orgId: string): Promise<number | null> {
  const [row] = await tx
    .select({ version: schema.accessVersions.version })
    .from(schema.accessVersions)
    .where(eq(schema.accessVersions.organizationId, orgId));
  return row?.version ?? null;
}

/** Reads every row the engine needs for one user (13 small queries, one transaction). */
export async function loadAccessData(
  tx: Transaction,
  orgId: string,
  userId: string,
): Promise<AccessData> {
  const [versionRow] = await tx
    .select({ version: schema.accessVersions.version })
    .from(schema.accessVersions)
    .where(eq(schema.accessVersions.organizationId, orgId));
  const { hierarchy, roles, members } = await loadPeople(tx, orgId);
  const me = members.find((m) => m.userId === userId);
  if (!me) throw new NotFoundError();
  const [profile] = await tx
    .select()
    .from(schema.accessProfiles)
    .where(
      and(
        eq(schema.accessProfiles.organizationId, orgId),
        eq(schema.accessProfiles.id, me.profileId),
      ),
    );
  if (!profile) throw new NotFoundError();
  const fieldRows = await tx
    .select()
    .from(schema.accessFieldPermissions)
    .where(
      and(
        eq(schema.accessFieldPermissions.organizationId, orgId),
        eq(schema.accessFieldPermissions.profileId, me.profileId),
      ),
    );
  const groupMembers = await tx
    .select()
    .from(schema.accessGroupMembers)
    .where(eq(schema.accessGroupMembers.organizationId, orgId));
  const defaults = await tx
    .select()
    .from(schema.accessModuleDefaults)
    .where(eq(schema.accessModuleDefaults.organizationId, orgId));
  const rules = await tx
    .select()
    .from(schema.accessSharingRules)
    .where(eq(schema.accessSharingRules.organizationId, orgId));
  const territories = await loadTerritories(tx, orgId);
  const teamModules = await loadTeamModules(tx, orgId, userId);
  const closedApps = await loadClosedApps(tx, orgId);
  const { masking, sandboxOf } = await maskingHere(tx, orgId);
  return {
    orgId,
    userId,
    version: versionRow?.version ?? 0,
    profile: {
      id: profile.id,
      name: profile.name,
      kind: profile.kind as ProfileKind,
      permissions: parseStoredPermissions(profile.permissions, profile.kind),
    },
    fieldRows: fieldRows.map((r) => ({
      module: r.module,
      field: r.fieldApiName,
      access: r.access as StoredFieldAccess,
    })),
    hierarchy,
    roles,
    members,
    groupMembers: groupMembers.map((g) => ({
      groupId: g.groupId,
      kind: g.memberKind as GroupMemberKind,
      memberId: g.memberId,
    })),
    defaults: defaults.map((d) => ({ module: d.module, level: d.level as DefaultAccess })),
    rules: rules.map((r) => ({
      id: r.id,
      module: r.module,
      sourceKind: r.sourceKind as SubjectKind,
      sourceId: r.sourceId,
      targetKind: r.targetKind as SubjectKind,
      targetId: r.targetId,
      level: r.level as SharingLevel,
    })),
    territories,
    teamModules,
    closedApps,
    ...(masking ? { masking } : {}),
    ...(sandboxOf ? { sandboxOf } : {}),
  };
}

type LoadDeps = {
  /** Opens an organisation-scoped transaction (`withOrg`), injected to avoid an import cycle. */
  withOrg: <T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>) => Promise<T>;
  cache?: SnapshotCache;
  /** Read inside an outer, uncommitted transaction: use the cache but never fill it (MEP-1519). */
  skipCacheWrite?: boolean;
};

/** With the masks of production, which are asked every time: a sandbox does not hear of a change. */
async function inSandbox(ctx: OrgContext, snapshot: AccessSnapshot): Promise<AccessSnapshot> {
  if (!snapshot.sandboxOf) return snapshot;
  const masking = await sandboxMasking(ctx, snapshot.sandboxOf, snapshot.profileId);
  return masking ? maskedAccess({ ...snapshot, masking }, []) : snapshot;
}

/**
 * Snapshot of the signed-in user. A cache hit costs no query: the version rides on the
 * membership query of `requireOrgContext` (`ctx.accessVersion`). Without a version (older
 * callers) the snapshot is built and keyed by the version read in the same transaction.
 */
export async function loadAccessSnapshot(ctx: OrgContext, deps: LoadDeps): Promise<AccessSnapshot> {
  const cache = deps.cache ?? snapshotCache;
  if (typeof ctx.accessVersion === "number") {
    const hit = cache.get(ctx.orgId, ctx.userId, ctx.accessVersion);
    if (hit) return inSandbox(ctx, hit);
  }
  const snapshot = await deps.withOrg(ctx, async (tx) =>
    buildAccessSnapshot(await loadAccessData(tx, ctx.orgId, ctx.userId)),
  );
  if (!deps.skipCacheWrite) cache.set(snapshot);
  return inSandbox(ctx, snapshot);
}
