import { getAccessSnapshot } from "../access";
import { wouldCircle } from "../access/hierarchy";
import { adminPermitted } from "../access-gate";
import { applyConfiguration } from "../configuration/apply";
import { type Change, compare, withNeeds } from "../configuration/diff";
import { fingerprint, type Item, type Items } from "../configuration/items";
import type { ItemPage } from "../configuration/kinds";
import { drizzleQuery, type Query, readItems } from "../configuration/read";
import { getDb } from "../database";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { moduleNamesOf } from "../records/fixture/made/store";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { forgetRecordStore, loadedStore, openRecordStore } from "../records/fixture/open-store";
import type { ModuleNamePair } from "../records/made-modules";
import { memberContext, withOrg } from "../tenancy";
import { ADD_SANDBOX_USERS, SANDBOX_STANDING } from "../tenancy/sandbox";
import type { OrgContext, Transaction } from "../tenancy/types";
import { slugInput } from "../tenancy/validation";
import { type CopyPlan, destroyCopy, makeCopy, pagesOf } from "./build";
import { NOT_COPIED_MODULES, withParents } from "./data";
import {
  SANDBOX_LIMITS,
  type Sandbox,
  type SandboxChange,
  type SandboxInput,
  type SandboxKind,
  sandboxChangeSchema,
  sandboxInputSchema,
} from "./model";

const missing = () =>
  new NotFoundError(errorText("sandboxNotFound", "This sandbox no longer exists."));
const stale = () =>
  new ConflictError(
    errorText("sandboxStale", "The sandbox was changed in the meantime. Open it again."),
  );

/** One change as it is shown: names only. `state` tells whether it is still the same later. */
export interface ShownChange extends Change {
  /** Whether the viewer has the right of the settings page the item belongs to. */
  allowed: boolean;
  state: string;
}
export interface DeploymentInput {
  changes: readonly { id: string; state: string }[];
  /** Production's own later changes of the same items may be replaced. */
  overwrite: boolean;
  note: string;
}
export interface DeployedItem {
  kind: string;
  module: string | null;
  name: string;
  action: Change["action"];
}
export interface Deployment {
  id: string;
  sandboxName: string;
  deployedBy: string;
  deployedAt: string;
  note: string;
  items: DeployedItem[];
}

/** Sandboxes are managed in production, by people whose profile allows it. */
const isManager = async (ctx: OrgContext): Promise<boolean> =>
  !ctx.sandboxOf && (await adminPermitted(ctx, "manageSandbox", getAccessSnapshot));
async function assertManager(ctx: OrgContext): Promise<void> {
  if (!(await isManager(ctx))) throw new ForbiddenError(undefined, "permission_denied");
}

type Row = Record<string, unknown>;
const asSandbox = (row: Row): Sandbox & { copyId: string; salt: string } => ({
  id: String(row.id),
  copyId: String(row.copy_id),
  salt: String(row.salt),
  name: String(row.name),
  description: String(row.description),
  slug: String(row.slug),
  kind: row.kind as SandboxKind,
  pages: row.items as string[] | null,
  modules: row.modules as string[],
  recordLimit: Number(row.record_limit),
  active: row.active === true,
  revision: Number(row.revision),
  userIds: (row.user_ids as string[] | null) ?? [],
  pausedIds: (row.paused_ids as string[] | null) ?? [],
  createdBy: String(row.created_by),
  createdAt: new Date(String(row.created_at)).toISOString(),
  updatedAt: new Date(String(row.updated_at)).toISOString(),
  builtAt: new Date(String(row.built_at)).toISOString(),
});
type StoredSandbox = ReturnType<typeof asSandbox>;
const shown = ({ copyId: _copy, salt: _salt, ...sandbox }: StoredSandbox): Sandbox => sandbox;

async function stored(query: Query, orgId: string, id?: string): Promise<StoredSandbox[]> {
  const rows = await query(
    `SELECT s.*, o.slug,
       (SELECT jsonb_agg(u.user_id ORDER BY u.user_id) FROM sandbox_users u
        WHERE u.organization_id = s.organization_id AND u.sandbox_id = s.id) AS user_ids,
       (SELECT jsonb_agg(u.user_id ORDER BY u.user_id) FROM sandbox_users u
        WHERE u.organization_id = s.organization_id AND u.sandbox_id = s.id
          AND NOT ${SANDBOX_STANDING}) AS paused_ids
     FROM sandboxes s JOIN organizations o ON o.id = s.copy_id AND o.sandbox_of = s.organization_id
     WHERE s.organization_id = $1 AND ($2::uuid IS NULL OR s.id = $2::uuid)
     ORDER BY s.created_at, s.id`,
    [orgId, id ?? null],
  );
  return rows.map(asSandbox);
}
async function storedOne(query: Query, orgId: string, id: string): Promise<StoredSandbox> {
  const [found] = /^[0-9a-f-]{36}$/i.test(id) ? await stored(query, orgId, id) : [];
  if (!found) throw missing();
  return found;
}

/** One transaction over production and the copy; nobody else changes sandboxes meanwhile. */
const inBoth = <T>(ctx: OrgContext, work: (tx: Transaction, query: Query) => Promise<T>) =>
  getDb().transaction(async (tx) => {
    const query = drizzleQuery(tx);
    await query("SELECT set_config('app.org_id', $1, true)", [ctx.orgId]);
    await query("SELECT 1 FROM organizations WHERE id = $1::uuid FOR NO KEY UPDATE", [ctx.orgId]);
    return work(tx, query);
  });

const isUnique = (error: unknown, constraint: string): boolean => {
  const { constraint: own, cause } = error as { constraint?: string; cause?: unknown };
  return own === constraint || (cause ? isUnique(cause, constraint) : false);
};
function readableError(error: unknown): unknown {
  if (isUnique(error, "organizations_slug_unique"))
    return new ValidationError({
      address: [errorText("sandboxAddressTaken", "This address is already in use.")],
    });
  if (isUnique(error, "sandboxes_name"))
    return new ValidationError({
      name: [errorText("sandboxNameTaken", "A sandbox with this name already exists.")],
    });
  return error;
}

/** Fields as the organization has them now; the record store has to be open. */
const fieldsOf = (orgId: string) => (module: string) =>
  fixtureCustomizationPort().readEffectiveSync(orgId, module).fields;

async function openModules(ctx: OrgContext): Promise<string[]> {
  await openRecordStore(ctx);
  const store = loadedStore(ctx.orgId);
  if (!store) throw new Error("Record state is unavailable");
  return moduleNamesOf(store.made).filter(
    (name) => !NOT_COPIED_MODULES.has(name) && !store.made.get(name)?.team,
  );
}

/**
 * Gives people in a copy the managers production gives them now. A manager who is not in the copy
 * is passed over for the next one above. A line that would lead back to the person, because others
 * were changed in the copy, stays out.
 */
async function followManagers(query: Query, orgId: string, copyId: string, ids: readonly string[]) {
  // Only the rows of the organization that is entered can be read.
  const linesOf = async (id: string) => {
    await query("SELECT set_config('app.org_id', $1, true)", [id]);
    const rows = await query(
      "SELECT user_id, role_id, reports_to FROM member_access WHERE organization_id = $1::uuid",
      [id],
    );
    return rows.map((row) => ({
      userId: String(row.user_id),
      roleId: String(row.role_id),
      reportsTo: row.reports_to === null ? null : String(row.reports_to),
    }));
  };
  const production = new Map((await linesOf(orgId)).map((row) => [row.userId, row.reportsTo]));
  const copy = new Map((await linesOf(copyId)).map((row) => [row.userId, row]));
  const rows = ids.flatMap((id) => copy.get(id) ?? []);
  // All of them first, so that a line the copy still has cannot look like a circle.
  for (const row of rows) row.reportsTo = null;
  for (const row of rows) {
    let manager = production.get(row.userId) ?? null;
    while (manager && !copy.has(manager)) manager = production.get(manager) ?? null;
    if (manager && !wouldCircle([...copy.values()], row.userId, manager)) row.reportsTo = manager;
  }
  await query(
    `UPDATE member_access a SET reports_to = l.reports_to
     FROM unnest($2::uuid[], $3::uuid[]) AS l(user_id, reports_to)
     WHERE a.organization_id = $1::uuid AND a.user_id = l.user_id`,
    [copyId, rows.map(({ userId }) => userId), rows.map(({ reportsTo }) => reportsTo)],
  );
}

async function setUsers(
  query: Query,
  orgId: string,
  sandbox: { id: string; copyId: string },
  userIds: readonly string[],
) {
  const ids = [...new Set(userIds)];
  const known = await query(
    `SELECT user_id FROM memberships WHERE organization_id = $1 AND user_id = ANY ($2::uuid[])`,
    [orgId, ids],
  );
  if (known.length !== ids.length)
    throw new ValidationError({
      userIds: [errorText("sandboxUserUnknown", "Choose members of this organization.")],
    });
  // The copy follows production here: somebody may have joined, or got another role or profile.
  await query(
    `INSERT INTO memberships (organization_id, user_id, role)
     SELECT $2::uuid, m.user_id, m.role FROM memberships m
     WHERE m.organization_id = $1 AND m.user_id = ANY ($3::uuid[])
     ON CONFLICT (organization_id, user_id) DO UPDATE SET role = excluded.role`,
    [orgId, sandbox.copyId, ids],
  );
  await query("SELECT set_config('app.org_id', $1, true)", [sandbox.copyId]);
  const placed = await query(
    `INSERT INTO member_access
     SELECT (jsonb_populate_record(NULL::member_access,
       to_jsonb(a) || jsonb_build_object('organization_id', $2::uuid, 'reports_to', null))).*
     FROM member_access a
     WHERE a.organization_id = $1 AND a.user_id = ANY ($3::uuid[])
       AND EXISTS (SELECT 1 FROM access_profiles p
         WHERE p.organization_id = $2::uuid AND p.id = a.profile_id)
       AND EXISTS (SELECT 1 FROM access_roles r
         WHERE r.organization_id = $2::uuid AND r.id = a.role_id)
     ON CONFLICT (organization_id, user_id)
       DO UPDATE SET profile_id = excluded.profile_id, role_id = excluded.role_id
     RETURNING user_id`,
    [orgId, sandbox.copyId, ids],
  );
  await followManagers(query, orgId, sandbox.copyId, ids);
  await query(
    `INSERT INTO access_versions (organization_id, version) VALUES ($1::uuid, 1)
     ON CONFLICT (organization_id) DO UPDATE SET version = access_versions.version + 1`,
    [sandbox.copyId],
  );
  await query("SELECT set_config('app.org_id', $1, true)", [orgId]);
  if (placed.length !== ids.length)
    throw new ConflictError(
      errorText(
        "sandboxUserWithoutPlace",
        "The sandbox does not have the profile or role of one of these users. Rebuild it first.",
      ),
    );
  await query(`DELETE FROM sandbox_users WHERE organization_id = $1 AND sandbox_id = $2::uuid`, [
    orgId,
    sandbox.id,
  ]);
  await query(ADD_SANDBOX_USERS, [orgId, sandbox.id, ids]);
}

async function setBaseline(
  query: Query,
  orgId: string,
  sandboxId: string,
  rows: readonly { kind: string; key: string; fingerprint: string }[],
) {
  await query(
    `INSERT INTO sandbox_baseline (organization_id, sandbox_id, kind, item_key, fingerprint)
     SELECT $1::uuid, $2::uuid, b.kind, b.item_key, b.fingerprint
     FROM unnest($3::text[], $4::text[], $5::text[]) AS b(kind, item_key, fingerprint)
     ON CONFLICT (organization_id, sandbox_id, kind, item_key)
       DO UPDATE SET fingerprint = excluded.fingerprint`,
    [
      orgId,
      sandboxId,
      rows.map(({ kind }) => kind),
      rows.map(({ key }) => key),
      rows.map((row) => row.fingerprint),
    ],
  );
}

export async function listSandboxes(ctx: OrgContext): Promise<Sandbox[]> {
  await assertManager(ctx);
  return withOrg(ctx, async (tx) => (await stored(drizzleQuery(tx), ctx.orgId)).map(shown));
}

/** The active sandboxes the person may enter, whoever manages them. */
export async function enterableSandboxes(
  ctx: OrgContext,
): Promise<{ name: string; slug: string }[]> {
  if (ctx.sandboxOf) return [];
  return withOrg(ctx, async (tx) =>
    (await stored(drizzleQuery(tx), ctx.orgId))
      .filter(
        ({ active, userIds, pausedIds }) =>
          active && userIds.includes(ctx.userId) && !pausedIds.includes(ctx.userId),
      )
      .map(({ name, slug }) => ({ name, slug })),
  );
}

export interface WayOut {
  /** Address of the production organization. */
  slug: string;
  /** The sandbox whose change set the person may open there. */
  changeSet: string | null;
}
/** Where a sandbox leads back to; null outside a sandbox. */
export async function sandboxWayOut(ctx: OrgContext): Promise<WayOut | null> {
  const production = ctx.sandboxOf ? await memberContext(ctx.sandboxOf, ctx.userId) : null;
  if (!production) return null;
  const sandbox = (await isManager(production))
    ? await withOrg(production, async (tx) =>
        (await stored(drizzleQuery(tx), production.orgId)).find(
          ({ copyId }) => copyId === ctx.orgId,
        ),
      )
    : undefined;
  return { slug: production.orgSlug, changeSet: sandbox?.id ?? null };
}

export interface SandboxChoices {
  /** Modules whose records can be copied, with those they cannot do without. */
  modules: { name: string; parents: string[] }[];
}
export async function sandboxChoices(ctx: OrgContext): Promise<SandboxChoices> {
  await assertManager(ctx);
  const modules = await openModules(ctx);
  const fields = fieldsOf(ctx.orgId);
  return {
    modules: modules.map((name) => ({
      name,
      parents: withParents([name], fields).filter((one) => one !== name && modules.includes(one)),
    })),
  };
}

export async function createSandbox(ctx: OrgContext, input: unknown): Promise<Sandbox> {
  await assertManager(ctx);
  const values: SandboxInput = parseInput(sandboxInputSchema, input);
  const modules = await openModules(ctx);
  if (values.kind === "partial") {
    if (!values.modules.length || values.modules.some((name) => !modules.includes(name)))
      throw new ValidationError({
        modules: [errorText("sandboxModules", "Choose at least one module.")],
      });
  }
  const slug = `${ctx.orgSlug}-${values.address}`;
  if (!slugInput.safeParse(slug).success)
    throw new ValidationError({
      address: [errorText("sandboxAddress", "Use lower-case letters, numbers and single hyphens.")],
    });
  const partial = values.kind === "partial";
  try {
    return await inBoth(ctx, async (tx, query) => {
      const present = await stored(query, ctx.orgId);
      if (present.length >= SANDBOX_LIMITS.sandboxes)
        throw new ConflictError(
          errorText("sandboxLimit", "There can be two sandboxes at a time. Delete one first."),
        );
      const copy = await makeCopy(tx, {
        parentId: ctx.orgId,
        slug,
        name: values.name,
        actorId: ctx.userId,
        kind: values.kind,
        pages: values.pages,
        modules: partial ? withParents(values.modules, fieldsOf(ctx.orgId)) : [],
        recordLimit: partial ? values.recordLimit : 0,
        slot: 1 + present.length,
        fieldsOf: fieldsOf(ctx.orgId),
        now: new Date(),
      });
      const [row] = await query(
        `INSERT INTO sandboxes (organization_id, salt, copy_id, name, description, kind, items,
           modules, record_limit, created_by, updated_by)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7::jsonb, $8::jsonb, $9::int, $10::uuid, $10::uuid)
         RETURNING id`,
        [
          ctx.orgId,
          copy.salt,
          copy.orgId,
          values.name,
          values.description,
          values.kind,
          values.pages && JSON.stringify(values.pages),
          JSON.stringify(partial ? values.modules : []),
          partial ? values.recordLimit : 0,
          ctx.userId,
        ],
      );
      const id = String(row?.id);
      await setBaseline(query, ctx.orgId, id, copy.baseline);
      await setUsers(query, ctx.orgId, { id, copyId: copy.orgId }, values.userIds);
      return shown(await storedOne(query, ctx.orgId, id));
    });
  } catch (error) {
    throw readableError(error);
  }
}

export async function changeSandbox(
  ctx: OrgContext,
  id: string,
  revision: number,
  input: unknown,
): Promise<Sandbox> {
  await assertManager(ctx);
  const values: SandboxChange = parseInput(sandboxChangeSchema, input);
  try {
    return await inBoth(ctx, async (_tx, query) => {
      const sandbox = await storedOne(query, ctx.orgId, id);
      if (sandbox.revision !== revision) throw stale();
      await query(
        `UPDATE sandboxes SET name = $3, description = $4, revision = revision + 1,
           updated_by = $5::uuid, updated_at = now()
         WHERE organization_id = $1 AND id = $2::uuid`,
        [ctx.orgId, id, values.name, values.description, ctx.userId],
      );
      await query(
        "UPDATE organizations SET name = $3 WHERE id = $1::uuid AND sandbox_of = $2::uuid",
        [sandbox.copyId, ctx.orgId, values.name],
      );
      await setUsers(query, ctx.orgId, sandbox, values.userIds);
      return shown(await storedOne(query, ctx.orgId, id));
    });
  } catch (error) {
    throw readableError(error);
  }
}

export async function setSandboxActive(
  ctx: OrgContext,
  id: string,
  active: boolean,
): Promise<Sandbox> {
  await assertManager(ctx);
  return inBoth(ctx, async (_tx, query) => {
    await storedOne(query, ctx.orgId, id);
    await query(
      `UPDATE sandboxes SET active = $3, revision = revision + 1, updated_by = $4::uuid,
         updated_at = now()
       WHERE organization_id = $1 AND id = $2::uuid`,
      [ctx.orgId, id, active, ctx.userId],
    );
    return shown(await storedOne(query, ctx.orgId, id));
  });
}

/** What the application keeps of an organization besides the database. */
export type DropFiles = (orgId: string) => Promise<void>;
async function forget(orgId: string, dropFiles: DropFiles) {
  forgetRecordStore(orgId);
  // Its rows are gone; a file that stays behind can be reached by nobody.
  await dropFiles(orgId).catch((error) => console.error("Files of a sandbox stayed", error));
}

/** A fresh copy under the same address. All changes made in the sandbox are lost. */
export async function rebuildSandbox(
  ctx: OrgContext,
  id: string,
  dropFiles: DropFiles,
): Promise<Sandbox> {
  await assertManager(ctx);
  const modules = await openModules(ctx);
  const [sandbox, old] = await inBoth(ctx, async (tx, query) => {
    const present = await stored(query, ctx.orgId);
    const before = await storedOne(query, ctx.orgId, id);
    await destroyCopy(tx, ctx.orgId, before.copyId);
    const plan: CopyPlan = {
      parentId: ctx.orgId,
      slug: before.slug,
      name: before.name,
      actorId: ctx.userId,
      kind: before.kind,
      pages: before.pages as ItemPage[] | null,
      modules: withParents(
        before.modules.filter((name) => modules.includes(name)),
        fieldsOf(ctx.orgId),
      ),
      recordLimit: before.recordLimit,
      slot: 1 + present.findIndex((one) => one.id === id),
      fieldsOf: fieldsOf(ctx.orgId),
      now: new Date(),
    };
    const copy = await makeCopy(tx, plan);
    await query(
      `UPDATE sandboxes SET copy_id = $3::uuid, salt = $4, revision = revision + 1,
         updated_by = $5::uuid, updated_at = now(), built_at = now()
       WHERE organization_id = $1 AND id = $2::uuid`,
      [ctx.orgId, id, copy.orgId, copy.salt, ctx.userId],
    );
    await query(
      "DELETE FROM sandbox_baseline WHERE organization_id = $1 AND sandbox_id = $2::uuid",
      [ctx.orgId, id],
    );
    await setBaseline(query, ctx.orgId, id, copy.baseline);
    // The copy has the rights of today, so nobody on the list has to wait any longer.
    if (before.userIds.length)
      await setUsers(query, ctx.orgId, { id, copyId: copy.orgId }, before.userIds);
    return [shown(await storedOne(query, ctx.orgId, id)), before.copyId];
  });
  await forget(old, dropFiles);
  return sandbox;
}

export async function deleteSandbox(
  ctx: OrgContext,
  id: string,
  dropFiles: DropFiles,
): Promise<{ name: string }> {
  await assertManager(ctx);
  const sandbox = await inBoth(ctx, async (tx, query) => {
    const before = await storedOne(query, ctx.orgId, id);
    await query("DELETE FROM sandboxes WHERE organization_id = $1 AND id = $2::uuid", [
      ctx.orgId,
      id,
    ]);
    await destroyCopy(tx, ctx.orgId, before.copyId);
    return before;
  });
  await forget(sandbox.copyId, dropFiles);
  return { name: sandbox.name };
}

interface Sides {
  sandbox: StoredSandbox;
  copy: Items;
  baseline: ReadonlyMap<string, string>;
}
async function readSides(ctx: OrgContext, id: string): Promise<Sides & { production: Items }> {
  const [sandbox, baseline, production] = await withOrg(ctx, async (tx) => {
    const query = drizzleQuery(tx);
    const found = await storedOne(query, ctx.orgId, id);
    const rows = await query(
      `SELECT kind, item_key, fingerprint FROM sandbox_baseline
       WHERE organization_id = $1 AND sandbox_id = $2::uuid`,
      [ctx.orgId, id],
    );
    return [
      found,
      new Map(rows.map((row) => [`${row.kind}/${row.item_key}`, String(row.fingerprint)])),
      await readItems(query, ctx.orgId),
    ] as const;
  });
  const copyCtx = { ...ctx, orgId: sandbox.copyId, orgSlug: sandbox.slug };
  const copy = await withOrg(copyCtx, (tx) => readItems(drizzleQuery(tx), sandbox.copyId));
  return { sandbox, baseline, production, copy };
}
const differences = ({ sandbox, baseline, copy }: Sides, production: Items): Change[] =>
  compare({
    baseline,
    sandbox: copy,
    production,
    salt: sandbox.salt,
    pages: pagesOf(sandbox.pages),
  });
const stateOf = (item: Item | undefined, salt: string) =>
  item ? fingerprint(item, salt).slice(0, 16) : "";

async function allowedRights(ctx: OrgContext, changes: readonly Change[]) {
  const rights = new Set(changes.map(({ right }) => right));
  const allowed = new Set<string>();
  for (const right of rights)
    if (
      right === "administrator"
        ? ctx.role === "admin"
        : await adminPermitted(ctx, right, getAccessSnapshot)
    )
      allowed.add(right);
  return allowed;
}

/** What was changed in the sandbox since it was copied. */
export async function sandboxChanges(
  ctx: OrgContext,
  id: string,
): Promise<{ sandbox: Sandbox; changes: ShownChange[] }> {
  await assertManager(ctx);
  const sides = await readSides(ctx, id);
  const { salt } = sides.sandbox;
  const changes = differences(sides, sides.production);
  const allowed = await allowedRights(ctx, changes);
  return {
    sandbox: shown(sides.sandbox),
    changes: changes.map((change) => ({
      ...change,
      allowed: allowed.has(change.right),
      state: `${stateOf(sides.copy.get(change.id), salt)}.${stateOf(sides.production.get(change.id), salt)}`,
    })),
  };
}

const NOTE_LENGTH = 500;
const AUDITED = { added: "created", changed: "updated", removed: "deleted" } as const;

/**
 * Takes the chosen changes over to production: all of them or none. Everything is compared again
 * while production's record store waits, so what is written is what the person saw.
 */
export async function deployChanges(
  ctx: OrgContext,
  id: string,
  { changes: chosen, overwrite, note }: DeploymentInput,
  options: { assertModuleNames?: (module: string, names: ModuleNamePair) => void } = {},
): Promise<{ items: DeployedItem[] }> {
  await assertManager(ctx);
  if (!chosen.length)
    throw new ValidationError({
      changes: [errorText("sandboxNothingChosen", "Choose at least one change.")],
    });
  if (note.length > NOTE_LENGTH)
    throw new ValidationError({
      note: [errorText("sandboxNoteLength", "The note is too long.")],
    });
  const sides = await readSides(ctx, id);
  const { sandbox, copy } = sides;
  const { salt } = sandbox;
  const allowed = await allowedRights(ctx, differences(sides, sides.production));
  const items = await applyConfiguration<Change[]>(ctx, {
    ...options,
    decide(production) {
      const all = differences(sides, production);
      const known = new Map(all.map((change) => [change.id, change]));
      const picked = chosen.map(({ id: one, state }) => {
        const change = known.get(one);
        if (
          !change ||
          state !== `${stateOf(copy.get(one), salt)}.${stateOf(production.get(one), salt)}`
        )
          throw new ConflictError(
            errorText(
              "changeSetOutdated",
              "The changes are no longer the ones you saw. Look at the list again.",
            ),
          );
        return change;
      });
      const ids = new Set(picked.map((change) => change.id));
      const lacking = [...withNeeds(all, ids)].find((one) => !ids.has(one));
      if (lacking)
        throw new ConflictError(
          errorText("changeSetNeeds", `“${known.get(lacking)?.name}” has to be deployed too.`, {
            name: known.get(lacking)?.name ?? "",
          }),
        );
      for (const change of picked) {
        if (!allowed.has(change.right)) throw new ForbiddenError(undefined, "permission_denied");
        const refusal = { name: change.name };
        if (change.obstacles.length)
          throw new ConflictError(
            errorText("changeSetObstacle", `“${change.name}” cannot be deployed.`, refusal),
          );
        if (change.conflict && !overwrite)
          throw new ConflictError(
            errorText(
              "changeSetConflict",
              `“${change.name}” was changed in production as well.`,
              refusal,
            ),
          );
      }
      return {
        salt,
        put: picked.flatMap((change) => copy.get(change.id) ?? []),
        remove: picked.flatMap((change) =>
          copy.has(change.id) ? [] : (production.get(change.id) ?? []),
        ),
        result: picked,
      };
    },
    async also(query, done) {
      // Whoever rebuilt or deleted the sandbox meanwhile was faster.
      const [still] = await query(
        `SELECT 1 AS found FROM sandboxes
         WHERE organization_id = $1 AND id = $2::uuid AND copy_id = $3::uuid FOR UPDATE`,
        [ctx.orgId, id, sandbox.copyId],
      );
      if (!still) throw stale();
      await setBaseline(
        query,
        ctx.orgId,
        id,
        done.flatMap((change) => {
          const item = copy.get(change.id);
          return item
            ? [{ kind: item.kind, key: item.key, fingerprint: fingerprint(item, salt) }]
            : [];
        }),
      );
      const gone = done.filter((change) => !copy.has(change.id)).map((change) => change.id);
      await query(
        `DELETE FROM sandbox_baseline WHERE organization_id = $1 AND sandbox_id = $2::uuid
         AND kind || '/' || item_key = ANY ($3::text[])`,
        [ctx.orgId, id, gone],
      );
      const [entry] = await query(
        `INSERT INTO sandbox_deployments
           (organization_id, sandbox_id, sandbox_name, deployed_by, note, items)
         VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6::jsonb) RETURNING id`,
        [
          ctx.orgId,
          id,
          sandbox.name,
          ctx.userId,
          note.trim(),
          JSON.stringify(done.map(deployedItem)),
        ],
      );
      await query(
        `INSERT INTO audit_log
           (organization_id, occurred_at, actor_id, area, action, module, target_id, target_name)
         SELECT $1::uuid, now(), $2::uuid, 'sandbox_deployment', i.action, i.module, $3,
           left(i.name, 300)
         FROM jsonb_to_recordset($4::jsonb) AS i(action text, module text, name text)`,
        [
          ctx.orgId,
          ctx.userId,
          String(entry?.id),
          JSON.stringify(
            done.map(({ action, module, name }) => ({ action: AUDITED[action], module, name })),
          ),
        ],
      );
    },
  });
  return { items: items.map(deployedItem) };
}
const deployedItem = ({ kind, module, name, action }: Change): DeployedItem => ({
  kind,
  module,
  name,
  action,
});

const HISTORY_SHOWN = 100;
export async function deploymentHistory(ctx: OrgContext): Promise<Deployment[]> {
  await assertManager(ctx);
  return withOrg(ctx, async (tx) => {
    const rows = await drizzleQuery(tx)(
      `SELECT * FROM sandbox_deployments WHERE organization_id = $1
       ORDER BY deployed_at DESC, id DESC LIMIT ${HISTORY_SHOWN}`,
      [ctx.orgId],
    );
    return rows.map((row) => ({
      id: String(row.id),
      sandboxName: String(row.sandbox_name),
      deployedBy: String(row.deployed_by),
      deployedAt: new Date(String(row.deployed_at)).toISOString(),
      note: String(row.note),
      items: row.items as unknown as DeployedItem[],
    }));
  });
}
