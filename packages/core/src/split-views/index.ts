import { isDeepStrictEqual } from "node:util";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import type { Criteria } from "../records/contract";
import { criteriaRows } from "../records/criteria-pattern";
import { VIEW_ACCESS, type ViewSharing } from "../records/custom-views";
import { type OrgContext, withOrg } from "../tenancy";
import {
  MAX_SPLIT_CRITERIA,
  MAX_SPLIT_NAME,
  MAX_SPLIT_PARTS,
  MAX_SPLIT_VIEWS,
  MIN_SPLIT_PARTS,
  SPLIT_PER_PART,
  type SplitPart,
  type SplitView,
  type SplitViewInput,
  type SplitViewList,
} from "./types";

export * from "./types";

/** Who looks, resolved by the server and never taken from a request. */
export interface SplitViewActor {
  roleId: string | null;
  administrator: boolean;
  /** `tools.manageViews` of the profile: needed to make, change or delete a split view. */
  managesViews: boolean;
}
export interface SplitViewDependencies {
  actor(ctx: OrgContext): Promise<SplitViewActor>;
  /** Refuses users and roles outside the organization. */
  checkSubjects(ctx: OrgContext, sharing: ViewSharing): Promise<void>;
  /** Refuses a module, field, value or column the acting person cannot use. */
  checkView(ctx: OrgContext, view: SplitViewInput, stored: SplitView | null): Promise<void>;
  /** Refuses a closed module; the answer takes out of a view what is hidden from the reader. */
  reader(ctx: OrgContext, module: string): Promise<(view: SplitView) => SplitView>;
}

const id = z.string().min(1).max(100);
const name = z
  .string()
  .trim()
  .min(1, { error: "Enter a name." })
  .max(MAX_SPLIT_NAME, { error: "The name is too long." });
const MAX_CRITERIA_BYTES = 20_000;
const columns = z
  .array(id)
  .min(1)
  .max(100)
  .refine((list) => new Set(list).size === list.length);
/** Only the size: whether the module has the fields is for `checkView`. */
const criteria = z.custom<Criteria>((value) => {
  if (typeof value !== "object" || value === null) return false;
  if (JSON.stringify(value).length > MAX_CRITERIA_BYTES) return false;
  const wellFormed = (node: unknown, depth: number): boolean =>
    typeof node === "object" &&
    node !== null &&
    depth <= 10 &&
    ("group" in node
      ? Array.isArray(node.group) && node.group.every((child) => wellFormed(child, depth + 1))
      : "field" in node && "comparator" in node && "value" in node);
  if (!wellFormed(value, 0)) return false;
  const rows = criteriaRows(value as Criteria).length;
  return rows >= 1 && rows <= MAX_SPLIT_CRITERIA;
});
const parts = <Part extends z.ZodType>(part: Part) =>
  z.array(part).min(MIN_SPLIT_PARTS).max(MAX_SPLIT_PARTS);
const common = {
  module: id,
  name,
  sharing: z
    .object({
      access: z.enum(VIEW_ACCESS),
      userIds: z.array(id).max(500),
      roleIds: z.array(id).max(500),
    })
    .strict(),
  perPart: z.literal([...SPLIT_PER_PART]),
};
const input = z.discriminatedUnion("basis", [
  z
    .object({
      ...common,
      basis: z.literal("field"),
      field: id,
      parts: parts(z.object({ value: z.string().min(1).max(255).nullable(), columns }).strict()),
    })
    .strict(),
  z
    .object({
      ...common,
      basis: z.literal("criteria"),
      field: z.null(),
      parts: parts(z.object({ name, criteria, columns }).strict()),
    })
    .strict(),
]);
const choice = z.object({ module: id, viewId: id.nullable() }).strict();

const isUuid = (value: string) => z.uuid().safeParse(value).success;
const notFound = () =>
  new NotFoundError(errorText("splitViewNotFound", "This split view does not exist any more."));
const changed = () =>
  new ConflictError(
    errorText("splitViewChanged", "This split view was changed meanwhile. Reload and try again."),
  );

type Row = Record<string, unknown>;

/** Split views of the module lists; every statement carries the organization besides RLS. */
export function createSplitViews(deps: SplitViewDependencies) {
  const project = (row: Row, ctx: OrgContext, actor: SplitViewActor): SplitView => {
    const mine = actor.managesViews && (row.created_by === ctx.userId || actor.administrator);
    return {
      id: String(row.id),
      module: String(row.module),
      name: String(row.name),
      sharing: {
        access: row.access as ViewSharing["access"],
        userIds: row.shared_users as string[],
        roleIds: row.shared_roles as string[],
      },
      basis: row.basis as SplitView["basis"],
      field: (row.field as string | null) ?? null,
      perPart: Number(row.per_part),
      parts: row.parts as SplitPart[],
      revision: Number(row.revision),
      createdBy: String(row.created_by),
      editable: mine,
      deletable: mine,
    };
  };
  /** Administrators look after every view, as they do for list views. */
  const visible = (view: SplitView, ctx: OrgContext, actor: SplitViewActor) =>
    view.createdBy === ctx.userId ||
    actor.administrator ||
    view.sharing.access === "everyone" ||
    (view.sharing.access === "selected" &&
      (view.sharing.userIds.includes(ctx.userId) ||
        (actor.roleId !== null && view.sharing.roleIds.includes(actor.roleId))));

  /** The stored view, unabridged, with what this person may do to it. */
  const find = async (ctx: OrgContext, viewId: string): Promise<SplitView> => {
    if (!isUuid(viewId)) throw notFound();
    const actor = await deps.actor(ctx);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`
        SELECT * FROM split_views WHERE organization_id = ${ctx.orgId} AND id = ${viewId}`),
    );
    const view = rows[0] && project(rows[0], ctx, actor);
    if (!view || !visible(view, ctx, actor)) throw notFound();
    return (await deps.reader(ctx, view.module))(view).editable
      ? view
      : { ...view, editable: false };
  };

  async function checked(
    ctx: OrgContext,
    raw: unknown,
    stored: SplitView | null,
  ): Promise<SplitViewInput> {
    const value = parseInput(input, raw) as SplitViewInput;
    if (!(await deps.actor(ctx)).managesViews)
      throw new ForbiddenError(undefined, "permission_denied");
    const refused = (field: string, key: string, text: string) =>
      new ValidationError({ [field]: [errorText(key, text)] });
    if (stored && stored.module !== value.module)
      throw refused("module", "splitModuleFixed", "A split view stays in its module.");
    const selected = value.sharing.access === "selected";
    const sharing: ViewSharing = {
      access: value.sharing.access,
      userIds: selected ? [...new Set(value.sharing.userIds)] : [],
      roleIds: selected ? [...new Set(value.sharing.roleIds)] : [],
    };
    if (selected && !sharing.userIds.length && !sharing.roleIds.length)
      throw refused("sharing", "viewSharingMissing", "Choose at least one user or role.");
    if (selected && !isDeepStrictEqual(sharing, stored?.sharing))
      await deps.checkSubjects(ctx, sharing);
    if (
      value.basis === "field" &&
      new Set(value.parts.map((part) => part.value)).size !== value.parts.length
    )
      throw refused("parts", "splitPartRepeated", "Each value can have one division.");
    const view = { ...value, sharing };
    await deps.checkView(ctx, view, stored);
    return view;
  }
  const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;

  return {
    async list(ctx: OrgContext, module: string): Promise<SplitViewList> {
      const [actor, readable] = await Promise.all([deps.actor(ctx), deps.reader(ctx, module)]);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT view.*, chosen.view_id IS NOT NULL AS is_default
          FROM split_views view
          LEFT JOIN split_view_defaults chosen
            ON chosen.organization_id = view.organization_id AND chosen.view_id = view.id
              AND chosen.user_id = ${ctx.userId}
          WHERE view.organization_id = ${ctx.orgId} AND view.module = ${module}
          ORDER BY view.id`),
      );
      const seen = rows.flatMap((row) => {
        const view = project(row, ctx, actor);
        return visible(view, ctx, actor)
          ? [{ view: readable(view), isDefault: row.is_default === true }]
          : [];
      });
      return {
        views: seen.map(({ view }) => view),
        defaultId: seen.find(({ isDefault }) => isDefault)?.view.id ?? null,
      };
    },
    async create(ctx: OrgContext, raw: unknown): Promise<SplitView> {
      const value = await checked(ctx, raw, null);
      const actor = await deps.actor(ctx);
      const { rows } = await withOrg(ctx, async (tx) => {
        // Two people at the limit take turns.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`split:${ctx.orgId}:${value.module}`}, 0))`,
        );
        return tx.execute(sql`
          INSERT INTO split_views (organization_id, module, created_by, name, basis, field,
            per_part, parts, access, shared_users, shared_roles)
          SELECT ${ctx.orgId}, ${value.module}, ${ctx.userId}, ${value.name}, ${value.basis},
            ${value.field}::text, ${value.perPart}, ${json(value.parts)}, ${value.sharing.access},
            ${json(value.sharing.userIds)}, ${json(value.sharing.roleIds)}
          WHERE (SELECT count(*) FROM split_views
            WHERE organization_id = ${ctx.orgId} AND module = ${value.module}) < ${MAX_SPLIT_VIEWS}
          RETURNING *`);
      });
      if (!rows[0])
        throw new ValidationError({
          name: [
            errorText(
              "splitViewLimit",
              `A module can have at most ${MAX_SPLIT_VIEWS} split views.`,
              { max: MAX_SPLIT_VIEWS },
            ),
          ],
        });
      return project(rows[0], ctx, actor);
    },
    /** `revision` is the one the person saw: a change made meanwhile is not overwritten. */
    async update(
      ctx: OrgContext,
      viewId: string,
      raw: unknown,
      revision: unknown,
    ): Promise<SplitView> {
      const current = await find(ctx, viewId);
      if (!current.editable) throw new ForbiddenError(undefined, "permission_denied");
      const value = await checked(ctx, raw, current);
      if (revision !== current.revision) throw changed();
      const actor = await deps.actor(ctx);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          UPDATE split_views SET name = ${value.name}, basis = ${value.basis},
            field = ${value.field}::text, per_part = ${value.perPart},
            parts = ${json(value.parts)}, access = ${value.sharing.access},
            shared_users = ${json(value.sharing.userIds)},
            shared_roles = ${json(value.sharing.roleIds)},
            revision = revision + 1, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${viewId}
            AND revision = ${current.revision}
          RETURNING *`),
      );
      if (!rows[0]) throw changed();
      return project(rows[0], ctx, actor);
    },
    /** Only the division goes; records and list views stay. */
    async remove(ctx: OrgContext, viewId: string): Promise<void> {
      if (!(await find(ctx, viewId)).deletable)
        throw new ForbiddenError(undefined, "permission_denied");
      await withOrg(ctx, (tx) =>
        tx.execute(sql`
          DELETE FROM split_views WHERE organization_id = ${ctx.orgId} AND id = ${viewId}`),
      );
    },
    /** The view this person opens first in a module; null forgets the choice. */
    async setDefault(ctx: OrgContext, raw: unknown): Promise<void> {
      const { module, viewId } = parseInput(choice, raw);
      if (viewId !== null && (await find(ctx, viewId)).module !== module) throw notFound();
      await withOrg(ctx, (tx) =>
        tx.execute(
          viewId === null
            ? sql`
              DELETE FROM split_view_defaults WHERE organization_id = ${ctx.orgId}
                AND user_id = ${ctx.userId} AND module = ${module}`
            : sql`
              INSERT INTO split_view_defaults (organization_id, user_id, module, view_id)
              VALUES (${ctx.orgId}, ${ctx.userId}, ${module}, ${viewId})
              ON CONFLICT (organization_id, user_id, module)
                DO UPDATE SET view_id = excluded.view_id`,
        ),
      );
    },
  };
}
