import { isAppError } from "@crm/core/errors";
import type { FieldDefinition, ListResult, RecordService, SortSpec } from "@crm/core/records";
import { queueBasis, queueFilters, type WorkQueue } from "@crm/core/work-queues/types";
import { PAGE_SIZE } from "./queues";
import { queueSort } from "./sort";

/**
 * Why a queue cannot be shown to this reader: its list view was deleted or is not shared with
 * them any more, a field it filters by is gone or hidden from them, or their profile does not
 * open the module.
 */
export type QueueProblem = "view" | "field" | "module";
export type MadeQueueData =
  | { id: string; problem: QueueProblem }
  | { id: string; columns: readonly FieldDefinition[]; result: ListResult; count: number };

type QueueReader = Pick<RecordService, "getModule" | "getView" | "listViews" | "list" | "count">;
type MayView = (module: string) => boolean;

async function orProblem<T>(queue: WorkQueue, work: () => Promise<T>): Promise<T | QueueProblem> {
  try {
    return await work();
  } catch (error) {
    if (!isAppError(error)) throw error;
    if (error.code === "field_forbidden") return "field";
    if (error.code === "forbidden" || error.code === "permission_denied") return "module";
    return queue.viewId ? "view" : "field";
  }
}

/** What a queue asks of the list: its own view, or the first one of the module and conditions. */
async function queueQuery(service: Pick<RecordService, "listViews">, queue: WorkQueue) {
  const filters = queueFilters(queue);
  const { viewId = await firstView(service, queue.module) } = queue;
  return { viewId, ...(filters ? { filters } : {}) };
}
async function firstView(service: Pick<RecordService, "listViews">, module: string) {
  const views = await service.listViews(module);
  return (views.find((view) => view.isDefault) ?? views[0])?.id ?? "";
}

/**
 * Rows and count of a queue somebody made, through the ordinary list of its module: `service`
 * belongs to the reader, so records, fields and views follow the reader's rights, whoever made
 * or shared the queue.
 */
export async function loadMadeQueue(
  service: QueueReader,
  mayView: MayView,
  queue: WorkQueue,
  page: number,
  sort?: SortSpec,
): Promise<MadeQueueData> {
  const { id, module, date } = queue;
  if (!mayView(module)) return { id, problem: "module" };
  const loaded = await orProblem(queue, async () => {
    const asked = await queueQuery(service, queue);
    const [metadata, view] = await Promise.all([
      service.getModule(module),
      service.getView(module, asked.viewId),
    ]);
    // A queue about a date shows that date.
    const names = new Set([...view.columns, ...(date ? [date.field] : [])]);
    const columns = [...names].flatMap(
      (name) => metadata.fields.find((field) => field.apiName === name) ?? [],
    );
    const query = { ...asked, page, perPage: PAGE_SIZE, ...queueSort(sort, columns) };
    const result = await service.list(module, query);
    return { id, columns, result, count: await service.count(module, asked) };
  });
  return typeof loaded === "string" ? { id, problem: loaded } : loaded;
}

/** The count of every queue, one after another so that other requests get their turn between. */
export async function countMadeQueues(
  service: Pick<RecordService, "count" | "listViews">,
  mayView: MayView,
  queues: readonly WorkQueue[],
): Promise<Record<string, number | null>> {
  const known = new Map<string, number | null>();
  const counts: Record<string, number | null> = {};
  for (const queue of queues) {
    const { id, module } = queue;
    // Queues that ask the same share one count.
    const key = JSON.stringify(queueBasis(queue));
    if (!known.has(key)) {
      await new Promise((resolve) => setImmediate(resolve));
      const count = mayView(module)
        ? await orProblem(queue, async () =>
            service.count(module, await queueQuery(service, queue)),
          )
        : "module";
      known.set(key, typeof count === "number" ? count : null);
    }
    counts[id] = known.get(key) ?? null;
  }
  return counts;
}
