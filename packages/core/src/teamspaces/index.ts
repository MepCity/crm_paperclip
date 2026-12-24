import { sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access/context";
import { bumpAccessVersion } from "../access/seed";
import { lockTeamspaces } from "../access/team-founding";
import { closedModules } from "../access/team-setup";
import { isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { audienceChoices, isInAudience, knownSubjects } from "../audience";
import { parse } from "../automation/validate";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import {
  DEFAULT_TEAMSPACE,
  linkIds,
  type MyTeamspaces,
  TEAMSPACE_LIMITS,
  type Teamspace,
  type TeamspaceInput,
  type TeamspaceItem,
  teamspaceInputSchema,
} from "./model";

export * from "./model";

export interface TeamspaceDependencies {
  /** Whether the person may change every teamspace (`admin.manageTeamspace`). */
  isManager(ctx: OrgContext): Promise<boolean>;
}

const missing = () => new NotFoundError(errorText("teamspaceNotFound", "Teamspace not found."));
const stale = () =>
  new ConflictError(
    errorText("teamspaceChanged", "Somebody else changed this teamspace. Open it again."),
  );
/** Of the row of the ready-made teamspace while it has no name of its own. */
const DEFAULT_KEY = "\u0001default";

const project = (row: Row): Teamspace => ({
  id: row.is_default ? DEFAULT_TEAMSPACE : String(row.id),
  name: String(row.name),
  description: String(row.description),
  icon: String(row.icon),
  items: row.items as Teamspace["items"],
  known: row.known as string[],
  adminUserId: String(row.admin_user_id),
  everyone: Boolean(row.everyone),
  subjects: row.subjects as Teamspace["subjects"],
  revision: Number(row.revision),
});
const READY: Teamspace = {
  id: DEFAULT_TEAMSPACE,
  name: "",
  description: "",
  icon: "",
  items: null,
  known: [],
  adminUserId: null,
  everyone: true,
  subjects: [],
  revision: 0,
};

const withoutLinks = (items: readonly TeamspaceItem[], gone: ReadonlySet<string>) =>
  items.flatMap((item): TeamspaceItem[] =>
    item.kind === "folder"
      ? [{ ...item, links: item.links.filter((link) => !gone.has(link)) }]
      : gone.has(item.id)
        ? []
        : [item],
  );
/** The space without the entries of team modules that are closed to the person. */
const shown = <T extends Pick<Teamspace, "items" | "known">>(
  space: T,
  closed: ReadonlySet<string>,
): T =>
  closed.size
    ? {
        ...space,
        items: space.items && withoutLinks(space.items, closed),
        known: space.known.filter((link) => !closed.has(link)),
      }
    : space;
/** Entries the person was not shown stay in their folder, or below everything without it. */
function withUnseen(
  items: readonly TeamspaceItem[],
  stored: readonly TeamspaceItem[],
  closed: ReadonlySet<string>,
): TeamspaceItem[] {
  const folders = new Set(items.flatMap((item) => (item.kind === "folder" ? [item.id] : [])));
  const kept = (id: string) =>
    stored.flatMap((item) =>
      item.kind === "folder" && item.id === id ? item.links.filter((link) => closed.has(link)) : [],
    );
  const loose = stored.flatMap((item) =>
    item.kind === "link" ? [item.id] : folders.has(item.id) ? [] : item.links,
  );
  return [
    ...items.map((item) =>
      item.kind === "folder" ? { ...item, links: [...item.links, ...kept(item.id)] } : item,
    ),
    ...loose.flatMap((id) => (closed.has(id) ? [{ kind: "link" as const, id }] : [])),
  ];
}

/**
 * Teamspaces of an organization. They arrange the menu: whether a module opens is decided by the
 * profile, in the menu as everywhere else. Only a team module opens to nobody outside its
 * teamspace (ADR 0046), so every change of a teamspace counts as one of the access rights.
 */
export function createTeamspaces(deps: TeamspaceDependencies) {
  const read = async (tx: Transaction, ctx: OrgContext): Promise<Teamspace[]> => {
    const spaces = rowsOf(
      await tx.execute(sql`SELECT * FROM teamspaces WHERE organization_id = ${ctx.orgId}
        ORDER BY position, id`),
    ).map(project);
    return spaces.some(({ id }) => id === DEFAULT_TEAMSPACE) ? spaces : [READY, ...spaces];
  };
  /** The teamspace of each team module. */
  const teamModuleHomes = async (ctx: OrgContext): Promise<ReadonlyMap<string, string>> =>
    new Map(
      [...((await getAccessSnapshot(ctx)).teamModules ?? [])].map(([module, { teamspaceId }]) => [
        module,
        teamspaceId,
      ]),
    );
  const inTurn = <T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> =>
    withOrg(ctx, async (tx) => {
      await lockTeamspaces(tx, ctx.orgId);
      const result = await work(tx);
      await bumpAccessVersion(tx, ctx.orgId);
      return result;
    });
  const assertManager = async (ctx: OrgContext) => {
    if (!(await deps.isManager(ctx))) throw new ForbiddenError(undefined, "permission_denied");
  };
  /** The space, for somebody who may change it; it does not exist for anybody else. */
  const editable = async (ctx: OrgContext, id: string): Promise<Teamspace> => {
    const found = (await withOrg(ctx, (tx) => read(tx, ctx))).find((space) => space.id === id);
    if (!found) throw missing();
    if (found.adminUserId !== ctx.userId && !(await deps.isManager(ctx))) throw missing();
    return found;
  };

  async function checked(ctx: OrgContext, raw: unknown, id: string | null) {
    const isDefault = id === DEFAULT_TEAMSPACE;
    const sent = parse(teamspaceInputSchema, raw);
    const input = { ...sent, items: withoutLinks(sent.items, await closedModules(ctx)) };
    const problems: Record<string, (string | ErrorText)[]> = {};
    if (!input.name && !isDefault)
      problems.name = [errorText("teamspaceName", "Enter a name for the teamspace.")];
    const links = linkIds(input.items);
    const folders = input.items.filter((item) => item.kind === "folder");
    if (new Set(links).size !== links.length)
      problems.items = [errorText("teamspaceTwice", "A module can be in a teamspace only once.")];
    else if (
      folders.length > TEAMSPACE_LIMITS.folders ||
      new Set(folders.map(({ id }) => id)).size !== folders.length
    )
      problems.items = [
        errorText("teamspaceFolders", "A teamspace can have at most {max} folders.", {
          max: TEAMSPACE_LIMITS.folders,
        }),
      ];
    const homes = await teamModuleHomes(ctx);
    if (links.some((link) => homes.has(link) && homes.get(link) !== id))
      problems.items = [
        errorText("teamspaceTeamModule", "A team module can only be in its own teamspace."),
      ];
    const choices = await audienceChoices(ctx);
    if (!choices.user.some(({ id }) => id === input.adminUserId))
      problems.adminUserId = [
        errorText("teamspaceAdmin", "Choose a member as the administrator of the teamspace."),
      ];
    const everyone = isDefault || input.everyone;
    const subjects = everyone ? [] : knownSubjects(choices, input.subjects);
    if (!everyone && !subjects.length)
      problems.subjects = [errorText("teamspacePeople", "Choose who can use the teamspace.")];
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return { ...input, everyone, subjects };
  }
  const named = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) !== "23505") throw error;
      throw new ValidationError({
        name: [errorText("teamspaceNameTaken", "Another teamspace already has this name.")],
      });
    }
  };
  const values = (input: TeamspaceInput, isDefault: boolean, known: readonly string[]) => ({
    key: isDefault && !input.name ? DEFAULT_KEY : foldCase(input.name),
    items: JSON.stringify(input.items),
    known: JSON.stringify(isDefault ? [...new Set([...known, ...input.known])] : []),
    subjects: JSON.stringify(input.subjects),
  });
  const insert = async (
    tx: Transaction,
    ctx: OrgContext,
    input: TeamspaceInput,
    isDefault: boolean,
  ): Promise<Teamspace> => {
    const { key, items, known, subjects } = values(input, isDefault, []);
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO teamspaces (organization_id, is_default, name, name_key,
          description, icon, items, known, admin_user_id, everyone, subjects, position,
          created_by, updated_by)
        VALUES (${ctx.orgId}, ${isDefault}, ${input.name}, ${key}, ${input.description},
          ${input.icon}, ${items}::jsonb, ${known}::jsonb, ${input.adminUserId},
          ${input.everyone}, ${subjects}::jsonb,
          ${
            isDefault
              ? sql`0`
              : sql`(SELECT coalesce(max(position), 0) + 1 FROM teamspaces
            WHERE organization_id = ${ctx.orgId})`
          }, ${ctx.userId}, ${ctx.userId})
        RETURNING *`),
    );
    return project(row as Row);
  };

  return {
    /** Every teamspace for a manager, else those the person administers. */
    async list(ctx: OrgContext): Promise<{ spaces: Teamspace[]; isManager: boolean }> {
      const [spaces, isManager, closed] = await Promise.all([
        withOrg(ctx, (tx) => read(tx, ctx)),
        deps.isManager(ctx),
        closedModules(ctx),
      ]);
      return {
        spaces: spaces
          .filter((space) => isManager || space.adminUserId === ctx.userId)
          .map((space) => shown(space, closed)),
        isManager,
      };
    },
    async get(ctx: OrgContext, id: string): Promise<Teamspace> {
      return shown(await editable(ctx, id), await closedModules(ctx));
    },
    async create(ctx: OrgContext, raw: unknown): Promise<Teamspace> {
      await assertManager(ctx);
      const input = await checked(ctx, raw, null);
      return named(() =>
        inTurn(ctx, async (tx) => {
          if ((await read(tx, ctx)).length >= TEAMSPACE_LIMITS.teamspaces)
            throw new ValidationError({
              name: [
                errorText("teamspaceLimit", "You can have at most {max} teamspaces.", {
                  max: TEAMSPACE_LIMITS.teamspaces,
                }),
              ],
            });
          return insert(tx, ctx, input, false);
        }),
      );
    },
    /** `revision` is the one the person saw. */
    async update(ctx: OrgContext, id: string, revision: number, raw: unknown): Promise<Teamspace> {
      const before = await editable(ctx, id);
      const isDefault = id === DEFAULT_TEAMSPACE;
      const [checkedInput, closed] = await Promise.all([checked(ctx, raw, id), closedModules(ctx)]);
      return named(() =>
        inTurn(ctx, async (tx) => {
          const now = (await read(tx, ctx)).find((space) => space.id === id);
          if (!now) throw missing();
          // The rights were read before the lock: they may have moved to somebody else since.
          if (now.revision !== revision || now.adminUserId !== before.adminUserId) throw stale();
          const input = {
            ...checkedInput,
            items: withUnseen(checkedInput.items, now.items ?? [], closed),
          };
          if (!now.revision) return insert(tx, ctx, input, true);
          const { key, items, known, subjects } = values(input, isDefault, now.known);
          const [row] = rowsOf(
            await tx.execute(sql`UPDATE teamspaces SET name = ${input.name}, name_key = ${key},
                description = ${input.description}, icon = ${input.icon}, items = ${items}::jsonb,
                known = ${known}::jsonb, admin_user_id = ${input.adminUserId},
                everyone = ${input.everyone}, subjects = ${subjects}::jsonb,
                revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
              WHERE organization_id = ${ctx.orgId}
                AND ${isDefault ? sql`is_default` : sql`id = ${id}`}
              RETURNING *`),
          );
          return shown(project(row as Row), closed);
        }),
      );
    },
    /** Its modules and web tabs stay; the people in it see their other teamspaces. */
    async remove(ctx: OrgContext, id: string): Promise<Teamspace> {
      if (!isUuid(id)) throw missing();
      const space = await editable(ctx, id);
      await inTurn(ctx, async (tx) => {
        const { rows } = await tx.execute(sql`SELECT 1 FROM team_modules
          WHERE organization_id = ${ctx.orgId} AND teamspace_id = ${id} LIMIT 1`);
        if (rows.length)
          throw new ConflictError(
            errorText(
              "teamspaceHasModules",
              "This teamspace has team modules. Delete them before the teamspace.",
            ),
          );
        await tx.execute(sql`DELETE FROM teamspaces
          WHERE organization_id = ${ctx.orgId} AND id = ${id} AND NOT is_default`);
      });
      return space;
    },
    /** The order of the switcher, for everybody. The ready-made teamspace stays first. */
    async reorder(ctx: OrgContext, ids: readonly string[]): Promise<void> {
      await assertManager(ctx);
      await inTurn(ctx, async (tx) => {
        const own = (await read(tx, ctx)).map(({ id }) => id).filter(isUuid);
        if (own.length !== ids.length || !own.every((id) => ids.includes(id))) throw stale();
        for (const [index, id] of ids.entries())
          await tx.execute(sql`UPDATE teamspaces SET position = ${index + 1}
            WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      });
    },

    /** The teamspaces the signed-in person can open, and the one that is open. */
    async mine(ctx: OrgContext): Promise<MyTeamspaces> {
      const [spaces, [row]] = await withOrg(ctx, async (tx) => [
        await read(tx, ctx),
        rowsOf(
          await tx.execute(sql`SELECT current, projects_hidden FROM teamspace_users
            WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`),
        ),
      ]);
      const [snapshot, isManager, closed] = await Promise.all([
        getAccessSnapshot(ctx),
        deps.isManager(ctx),
        closedModules(ctx),
      ]);
      const open = spaces.filter(
        (space) => space.everyone || isInAudience(snapshot, space.subjects),
      );
      return {
        spaces: open.map((space) => {
          const { id, name, icon, items, known, adminUserId } = shown(space, closed);
          const canEdit = isManager || adminUserId === ctx.userId;
          return { id, name, icon, items, known, canEdit };
        }),
        current: open.some(({ id }) => id === row?.current)
          ? String(row?.current)
          : DEFAULT_TEAMSPACE,
        ...(row?.projects_hidden === true ? { projectsHidden: true } : {}),
      };
    },
    async choose(ctx: OrgContext, id: string): Promise<void> {
      const { spaces } = await this.mine(ctx);
      if (!spaces.some((space) => space.id === id)) throw missing();
      await withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO teamspace_users (organization_id, user_id, current)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${id})
          ON CONFLICT (organization_id, user_id) DO UPDATE SET current = excluded.current`),
      );
    },
    /** Takes the introduction of Projects out of this person's menu until the app is installed. */
    async hideProjects(ctx: OrgContext): Promise<void> {
      await withOrg(ctx, (tx) =>
        tx.execute(sql`INSERT INTO teamspace_users (organization_id, user_id, current, projects_hidden)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${DEFAULT_TEAMSPACE}, true)
          ON CONFLICT (organization_id, user_id) DO UPDATE SET projects_hidden = true`),
      );
    },
  };
}
export type Teamspaces = ReturnType<typeof createTeamspaces>;
