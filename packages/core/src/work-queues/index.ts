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
  HOME_QUEUE_VIEW,
  MAX_QUEUE_CRITERIA,
  MAX_QUEUE_NAME,
  MAX_QUEUE_SPAN,
  MAX_QUEUE_VIEWS,
  MAX_QUEUES,
  QUEUE_DATE_COMPARATORS,
  QUEUE_DATE_UNITS,
  QUEUE_LAYOUTS,
  type QueueLayoutType,
  queueBasis,
  type WorkQueue,
  type WorkQueueEntry,
  type WorkQueuePreferences,
  type WorkQueueView,
  type WorkQueueViewInput,
} from "./types";

export * from "./types";

/** Who looks, resolved by the server and never taken from a request. */
export interface WorkQueueActor {
  roleId: string | null;
  administrator: boolean;
  /** `tools.manageViews` of the profile: sharing needs it, as for list views. */
  managesViews: boolean;
}
export interface WorkQueueDependencies {
  actor(ctx: OrgContext): Promise<WorkQueueActor>;
  /** Refuses users and roles outside the organization. */
  checkSubjects(ctx: OrgContext, sharing: ViewSharing): Promise<void>;
  /** Refuses a module, list view, field or user the acting person cannot use. */
  checkQueue(ctx: OrgContext, queue: WorkQueue): Promise<void>;
}

const id = z.string().min(1).max(100);
const queueName = z
  .string()
  .trim()
  .min(1, { error: "Enter a name." })
  .max(MAX_QUEUE_NAME, { error: "The name is too long." });
const MAX_CRITERIA_BYTES = 20_000;
/** Only the shape: whether the module has the fields is for `checkQueue`. */
const criteria = z.custom<Criteria>((value) => {
  const rows = (node: unknown, depth: number): number => {
    if (typeof node !== "object" || node === null || depth > 10) return Number.NaN;
    if ("group" in node)
      return Array.isArray(node.group)
        ? node.group.reduce((sum: number, child) => sum + rows(child, depth + 1), 0)
        : Number.NaN;
    return "field" in node && "comparator" in node && "value" in node ? 1 : Number.NaN;
  };
  return rows(value, 0) >= 1 && JSON.stringify(value).length <= MAX_CRITERIA_BYTES;
});
const entry = z.union([
  z.object({ ready: z.string().regex(/^[a-z-]{1,40}$/) }).strict(),
  z
    .object({
      id: z.uuid(),
      name: queueName,
      module: id,
      viewId: id.optional(),
      date: z
        .object({
          field: id,
          comparator: z.enum(QUEUE_DATE_COMPARATORS),
          count: z.int().min(1).max(MAX_QUEUE_SPAN),
          unit: z.enum(QUEUE_DATE_UNITS),
        })
        .strict()
        .optional(),
      criteria: criteria.optional(),
      owner: z.union([z.literal("me"), z.object({ userId: id }).strict()]).optional(),
    })
    .strict()
    .refine(
      ({ viewId, date, criteria }) =>
        [viewId, date, criteria].filter((basis) => basis !== undefined).length === 1,
      { error: "Choose what the queue is based on." },
    ),
]);
const input = z
  .object({
    name: z.string().trim().max(MAX_QUEUE_NAME),
    sharing: z
      .object({
        access: z.enum(VIEW_ACCESS),
        userIds: z.array(id).max(500),
        roleIds: z.array(id).max(500),
      })
      .strict(),
    queues: z.array(entry).max(100),
  })
  .strict();
const ids = z.array(z.string().min(1).max(201)).max(1000);
const preferences = z
  .object({
    currentView: id,
    currentQueue: id,
    viewOrder: ids,
    hiddenViews: ids,
    hiddenQueues: ids,
    layout: z.enum(QUEUE_LAYOUTS),
  })
  .partial()
  .strict();
const isMade = (item: WorkQueueEntry): item is WorkQueue => !("ready" in item);
const isUuid = (value: string) => z.uuid().safeParse(value).success;
const notFound = () =>
  new NotFoundError(errorText("queueViewNotFound", "This queue view does not exist any more."));
const changed = () =>
  new ConflictError(
    errorText("queueViewChanged", "This queue view was changed meanwhile. Reload and try again."),
  );
const refused = (field: string, key: string, text: string, values?: Record<string, number>) =>
  new ValidationError({ [field]: [errorText(key, text, values)] });

type Row = Record<string, unknown>;

/** Queue views and personal choices; every statement carries the organization besides RLS. */
export function createWorkQueues(deps: WorkQueueDependencies) {
  const project = (row: Row, ctx: OrgContext, actor: WorkQueueActor): WorkQueueView => ({
    id: row.is_home === true ? HOME_QUEUE_VIEW : String(row.id),
    name: String(row.name),
    sharing: {
      access: row.access as ViewSharing["access"],
      userIds: row.shared_users as string[],
      roleIds: row.shared_roles as string[],
    },
    queues: row.queues as WorkQueueEntry[],
    revision: Number(row.revision),
    createdBy: String(row.created_by),
    editable: row.created_by === ctx.userId || (actor.administrator && actor.managesViews),
  });
  /** Somebody else's private view does not exist for this person, administrators included. */
  const visible = (view: WorkQueueView, ctx: OrgContext, actor: WorkQueueActor) =>
    view.createdBy === ctx.userId ||
    view.sharing.access === "everyone" ||
    (view.sharing.access === "selected" &&
      (view.sharing.userIds.includes(ctx.userId) ||
        (actor.roleId !== null && view.sharing.roleIds.includes(actor.roleId))));
  const emptyHome = (ctx: OrgContext): WorkQueueView => ({
    id: HOME_QUEUE_VIEW,
    name: "",
    sharing: { access: "only_me", userIds: [], roleIds: [] },
    queues: [],
    revision: 0,
    createdBy: ctx.userId,
    editable: true,
  });

  const list = async (ctx: OrgContext): Promise<WorkQueueView[]> => {
    const actor = await deps.actor(ctx);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`
        SELECT * FROM work_queue_views
        WHERE organization_id = ${ctx.orgId}
          AND (created_by = ${ctx.userId} OR access <> 'only_me')
        ORDER BY is_home DESC, id`),
    );
    const views = rows
      .map((row) => project(row, ctx, actor))
      .filter((view) => visible(view, ctx, actor));
    return views[0]?.id === HOME_QUEUE_VIEW ? views : [emptyHome(ctx), ...views];
  };
  const find = async (ctx: OrgContext, viewId: string): Promise<WorkQueueView> =>
    (await list(ctx)).find((view) => view.id === viewId) ??
    (() => {
      throw notFound();
    })();
  const editable = async (ctx: OrgContext, viewId: string): Promise<WorkQueueView> => {
    const view = await find(ctx, viewId);
    if (!view.editable) throw new ForbiddenError(undefined, "permission_denied");
    return view;
  };

  async function checked(
    ctx: OrgContext,
    raw: unknown,
    current: WorkQueueView | null,
  ): Promise<WorkQueueViewInput> {
    const value = parseInput(input, raw) as WorkQueueViewInput;
    const home = current?.id === HOME_QUEUE_VIEW;
    if (!home && !value.name) throw refused("name", "queueNameMissing", "Enter a name.");
    const { access } = value.sharing;
    const selected = access === "selected";
    const sharing: ViewSharing = {
      access,
      userIds: selected ? [...new Set(value.sharing.userIds)] : [],
      roleIds: selected ? [...new Set(value.sharing.roleIds)] : [],
    };
    if (home && access !== "only_me")
      throw refused("sharing", "queueHomeShared", "My Workqueue is personal.");
    if (access !== "only_me" && !(await deps.actor(ctx)).managesViews)
      throw new ForbiddenError(undefined, "permission_denied");
    if (selected && !sharing.userIds.length && !sharing.roleIds.length)
      throw refused("sharing", "viewSharingMissing", "Choose at least one user or role.");
    if (selected && !isDeepStrictEqual(sharing, current?.sharing))
      await deps.checkSubjects(ctx, sharing);

    if (!home && !value.queues.every(isMade))
      throw refused("queues", "queueReadyMade", "Ready-made queues belong to My Workqueue.");
    const made = value.queues.filter(isMade);
    if (made.length > MAX_QUEUES)
      throw refused("queues", "queueLimit", `A queue view can have at most ${MAX_QUEUES} queues.`, {
        max: MAX_QUEUES,
      });
    const keys = value.queues.map((item) => (isMade(item) ? item.id : item.ready));
    if (new Set(keys).size !== keys.length)
      throw refused("queues", "queueRepeated", "Each queue can be listed once.");
    if (made.some((queue) => criteriaRows(queue.criteria ?? null).length > MAX_QUEUE_CRITERIA))
      throw refused(
        "queues",
        "queueCriteriaLimit",
        `A queue can have at most ${MAX_QUEUE_CRITERIA} conditions.`,
        { max: MAX_QUEUE_CRITERIA },
      );
    // A stored queue stays around even when its list view is gone for the person who edits.
    const stored = new Map((current?.queues ?? []).filter(isMade).map((item) => [item.id, item]));
    for (const queue of made) {
      const old = stored.get(queue.id);
      if (!old || !isDeepStrictEqual(queueBasis(old), queueBasis(queue)))
        await deps.checkQueue(ctx, queue);
    }
    return { name: home ? "" : value.name, sharing, queues: value.queues };
  }

  return {
    list,
    find,
    async create(ctx: OrgContext, raw: unknown): Promise<WorkQueueView> {
      const value = await checked(ctx, raw, null);
      const actor = await deps.actor(ctx);
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          INSERT INTO work_queue_views
            (organization_id, created_by, name, access, shared_users, shared_roles, queues)
          SELECT ${ctx.orgId}, ${ctx.userId}, ${value.name}, ${value.sharing.access},
            ${JSON.stringify(value.sharing.userIds)}::jsonb,
            ${JSON.stringify(value.sharing.roleIds)}::jsonb, ${JSON.stringify(value.queues)}::jsonb
          WHERE (SELECT count(*) FROM work_queue_views
            WHERE organization_id = ${ctx.orgId} AND created_by = ${ctx.userId}
              AND NOT is_home) < ${MAX_QUEUE_VIEWS}
          RETURNING *`),
      );
      if (!rows[0])
        throw refused(
          "name",
          "queueViewLimit",
          `You can have at most ${MAX_QUEUE_VIEWS} queue views.`,
          { max: MAX_QUEUE_VIEWS },
        );
      return project(rows[0], ctx, actor);
    },
    /** `revision` is the one the person saw: a change made meanwhile is not overwritten. */
    async update(
      ctx: OrgContext,
      viewId: string,
      raw: unknown,
      revision: unknown,
    ): Promise<WorkQueueView> {
      const current = await editable(ctx, viewId);
      const value = await checked(ctx, raw, current);
      if (revision !== current.revision) throw changed();
      const actor = await deps.actor(ctx);
      const queues = sql`${JSON.stringify(value.queues)}::jsonb`;
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(
          viewId === HOME_QUEUE_VIEW
            ? sql`
              INSERT INTO work_queue_views AS view
                (organization_id, created_by, is_home, name, access, queues)
              VALUES (${ctx.orgId}, ${ctx.userId}, true, '', 'only_me', ${queues})
              ON CONFLICT (organization_id, created_by) WHERE is_home DO UPDATE
                SET queues = excluded.queues, revision = view.revision + 1, updated_at = now()
                WHERE view.revision = ${current.revision}
              RETURNING *`
            : sql`
              UPDATE work_queue_views SET name = ${value.name}, access = ${value.sharing.access},
                shared_users = ${JSON.stringify(value.sharing.userIds)}::jsonb,
                shared_roles = ${JSON.stringify(value.sharing.roleIds)}::jsonb,
                queues = ${queues}, revision = revision + 1, updated_at = now()
              WHERE organization_id = ${ctx.orgId} AND id = ${viewId}
                AND revision = ${current.revision}
              RETURNING *`,
        ),
      );
      if (!rows[0]) throw changed();
      return project(rows[0], ctx, actor);
    },
    /** The list views its queues show stay; only the grouping goes. */
    async remove(ctx: OrgContext, viewId: string): Promise<void> {
      if (!isUuid(viewId)) throw notFound();
      await editable(ctx, viewId);
      await withOrg(ctx, (tx) =>
        tx.execute(sql`
          DELETE FROM work_queue_views
          WHERE organization_id = ${ctx.orgId} AND id = ${viewId} AND NOT is_home`),
      );
    },
    async preferences(ctx: OrgContext): Promise<WorkQueuePreferences> {
      const { rows } = await withOrg(ctx, (tx) =>
        tx.execute(sql`
          SELECT * FROM work_queue_preferences
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`),
      );
      const row = rows[0];
      return {
        currentView: (row?.current_view as string | null | undefined) ?? null,
        currentQueue: (row?.current_queue as string | null | undefined) ?? null,
        viewOrder: (row?.view_order as string[] | undefined) ?? [],
        hiddenViews: (row?.hidden_views as string[] | undefined) ?? [],
        hiddenQueues: (row?.hidden_queues as string[] | undefined) ?? [],
        layout: (row?.layout as QueueLayoutType | undefined) ?? "category",
      };
    },
    /** Changes only what is named. */
    async setPreferences(ctx: OrgContext, raw: unknown): Promise<void> {
      const change = parseInput(preferences, raw);
      const json = (value: readonly string[] | undefined) =>
        value ? sql`${JSON.stringify([...new Set(value)])}::jsonb` : sql`NULL::jsonb`;
      const view = sql`${change.currentView ?? null}::text`;
      const queue = sql`${change.currentQueue ?? null}::text`;
      const layout = sql`${change.layout ?? null}::text`;
      const order = json(change.viewOrder);
      const hiddenViews = json(change.hiddenViews);
      const hiddenQueues = json(change.hiddenQueues);
      await withOrg(ctx, (tx) =>
        tx.execute(sql`
          INSERT INTO work_queue_preferences AS chosen (organization_id, user_id, current_view,
            current_queue, view_order, hidden_views, hidden_queues, layout)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${view}, ${queue}, coalesce(${order}, '[]'),
            coalesce(${hiddenViews}, '[]'), coalesce(${hiddenQueues}, '[]'),
            coalesce(${layout}, 'category'))
          ON CONFLICT (organization_id, user_id) DO UPDATE SET
            current_view = coalesce(${view}, chosen.current_view),
            current_queue = coalesce(${queue}, chosen.current_queue),
            view_order = coalesce(${order}, chosen.view_order),
            hidden_views = coalesce(${hiddenViews}, chosen.hidden_views),
            hidden_queues = coalesce(${hiddenQueues}, chosen.hidden_queues),
            layout = coalesce(${layout}, chosen.layout)`),
      );
    },
  };
}
