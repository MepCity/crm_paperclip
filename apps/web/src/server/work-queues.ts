import { listMembers, type OrgContext } from "@crm/core";
import {
  closedModules,
  getAccessSnapshot,
  isCatalogueModule,
  listRoleNames,
} from "@crm/core/access";
import { errorText, isAppError, ValidationError } from "@crm/core/errors";
import type { ViewSharing } from "@crm/core/records";
import { criteriaFit } from "@crm/core/records/criteria-fit";
import {
  createWorkQueues,
  HOME_QUEUE_VIEW,
  queueFilters,
  queueKey,
  type WorkQueue,
  type WorkQueuePreferences,
  type WorkQueueView,
} from "@crm/core/work-queues";
import { permissionAllows } from "@/lib/access/route-permission";
import { getRecordService } from "@/lib/records";
import { countMadeQueues } from "@/modules/workqueue/made-queues";

/** Whether the reader's profile opens the list of a module. */
export async function queueModuleGate(ctx: OrgContext): Promise<(module: string) => boolean> {
  const snapshot = await getAccessSnapshot(ctx);
  return (module) =>
    // The record store calls Meetings "Events".
    (module === "Events" || isCatalogueModule(module)) &&
    permissionAllows(snapshot, { module, action: "view" });
}

const store = createWorkQueues({
  async actor(ctx) {
    const snapshot = await getAccessSnapshot(ctx);
    const administrator = snapshot.profileKind === "administrator";
    return {
      roleId: snapshot.roleId,
      administrator,
      managesViews: administrator || snapshot.permissions.tools.manageViews,
    };
  },
  async checkSubjects(ctx, { userIds, roleIds }) {
    const [members, roles] = await Promise.all([listMembers(ctx), listRoleNames(ctx)]);
    if (
      userIds.some((id) => !members.some((member) => member.userId === id)) ||
      roleIds.some((id) => !roles.some((role) => role.id === id))
    )
      throw new ValidationError({
        sharing: [
          errorText(
            "queueSharingUnknown",
            "Share the queue view only with users and roles of this organization.",
          ),
        ],
      });
  },
  async checkQueue(ctx, queue) {
    const { module, viewId, owner } = queue;
    const service = getRecordService(ctx);
    const opened = async <T>(read: Promise<T>) =>
      read.catch((error: unknown) => {
        if (isAppError(error)) return undefined;
        throw error;
      });
    const metadata = (await queueModuleGate(ctx))(module)
      ? await opened(service.getModule(module))
      : undefined;
    if (!metadata || (viewId && !(await opened(service.getView(module, viewId)))))
      throw new ValidationError({
        queues: [
          errorText("queueViewUnknown", "Choose a module and a list view that you can open."),
        ],
      });
    const filters = queueFilters(queue);
    if (filters && !criteriaFit(filters, metadata.fields))
      throw new ValidationError({
        queues: [
          errorText("queueFieldUnknown", "Choose fields and values that the module offers you."),
        ],
      });
    if (
      typeof owner === "object" &&
      !(await listMembers(ctx)).some((member) => member.userId === owner.userId)
    )
      throw new ValidationError({
        queues: [errorText("queueOwnerUnknown", "Choose a user of this organization.")],
      });
  },
});

const isMadeQueue = (entry: WorkQueueView["queues"][number]): entry is WorkQueue =>
  !("ready" in entry);

/** Everybody a queue view is shared with also sees the list view. */
function covers(view: ViewSharing, queue: ViewSharing, owner: string): boolean {
  if (queue.access === "only_me" || view.access === "everyone") return true;
  if (queue.access === "everyone" || view.access === "only_me") return false;
  return (
    queue.userIds.every((id) => id === owner || view.userIds.includes(id)) &&
    queue.roleIds.every((id) => view.roleIds.includes(id))
  );
}

/** Queues whose list view fewer people see than the queue view; those people get a message. */
async function narrowerQueues(ctx: OrgContext, view: WorkQueueView): Promise<string[]> {
  if (view.sharing.access === "only_me") return [];
  const service = getRecordService(ctx);
  const names = await Promise.all(
    view.queues.filter(isMadeQueue).map(async ({ module, viewId, name }) => {
      if (!viewId) return [];
      try {
        const { details } = await service.getView(module, viewId);
        return !details || covers(details.sharing, view.sharing, details.createdBy) ? [] : [name];
      } catch (error) {
        if (isAppError(error)) return [name];
        throw error;
      }
    }),
  );
  return names.flat();
}

export interface SavedQueueView {
  view: WorkQueueView;
  narrower: string[];
}
const saved = async (ctx: OrgContext, view: WorkQueueView): Promise<SavedQueueView> => ({
  view,
  narrower: await narrowerQueues(ctx, view),
});

export async function createQueueView(ctx: OrgContext, body: unknown): Promise<SavedQueueView> {
  return saved(ctx, await store.create(ctx, body));
}
export async function updateQueueView(
  ctx: OrgContext,
  viewId: string,
  body: unknown,
): Promise<SavedQueueView> {
  const { revision, ...input } = (body ?? {}) as Record<string, unknown>;
  return saved(ctx, await store.update(ctx, viewId, input, revision));
}
export const removeQueueView = store.remove;
export const setQueuePreferences = store.setPreferences;

export interface QueueLayout {
  /** In the reader's own order. */
  views: readonly WorkQueueView[];
  preferences: WorkQueuePreferences;
}
export async function loadQueueLayout(ctx: OrgContext): Promise<QueueLayout> {
  const [stored, preferences, closed] = await Promise.all([
    store.list(ctx),
    store.preferences(ctx),
    closedModules(ctx),
  ]);
  // Somebody else's queue over a team module closed to the reader; whoever edits sees them all.
  const views = stored.map((view) =>
    view.editable
      ? view
      : {
          ...view,
          queues: view.queues.filter((entry) => !isMadeQueue(entry) || !closed.has(entry.module)),
        },
  );
  const place = ({ id }: WorkQueueView) => {
    const at = preferences.viewOrder.indexOf(id);
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  return { views: [...views].sort((a, b) => place(a) - place(b)), preferences };
}

/** Counts of the queues people made in one view; those the reader hides are left out. */
export async function queueViewCounts(ctx: OrgContext, viewId = HOME_QUEUE_VIEW) {
  const [view, { hiddenQueues }] = await Promise.all([
    store.find(ctx, viewId),
    store.preferences(ctx),
  ]);
  const shown = view.queues
    .filter(isMadeQueue)
    .filter(({ id }) => !hiddenQueues.includes(queueKey(viewId, id)));
  return countMadeQueues(getRecordService(ctx), await queueModuleGate(ctx), shown);
}
