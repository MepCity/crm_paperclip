import { isAppError } from "@crm/core/errors";
import type { FieldDefinition, ListResult, RecordService, SortSpec } from "@crm/core/records";
import type { WorkQueue } from "@crm/core/work-queues/types";
import { PAGE_SIZE } from "./queues";
import { queueSort } from "./sort";

/**
 * Why a queue cannot be shown to this reader: its list view was deleted or is not shared with
 * them any more, or their profile does not open the module.
 */
export type QueueProblem = "view" | "module";
export type MadeQueueData =
  | { id: string; problem: QueueProblem }
  | { id: string; columns: readonly FieldDefinition[]; result: ListResult; count: number };

type QueueReader = Pick<RecordService, "getModule" | "getView" | "list" | "count">;
type MayView = (module: string) => boolean;

async function orProblem<T>(work: () => Promise<T>): Promise<T | QueueProblem> {
  try {
    return await work();
  } catch (error) {
    if (!isAppError(error)) throw error;
    return error.code === "forbidden" || error.code === "permission_denied" ? "module" : "view";
  }
}

/**
 * Rows and count of a queue somebody made, through the ordinary list of its module: `service`
 * belongs to the reader, so records, fields and views follow the reader's rights, whoever made
 * or shared the queue.
 */
export async function loadMadeQueue(
  service: QueueReader,
  mayView: MayView,
  { id, module, viewId }: WorkQueue,
  page: number,
  sort?: SortSpec,
): Promise<MadeQueueData> {
  if (!mayView(module)) return { id, problem: "module" };
  const loaded = await orProblem(async () => {
    const [metadata, view] = await Promise.all([
      service.getModule(module),
      service.getView(module, viewId),
    ]);
    const columns = view.columns.flatMap(
      (name) => metadata.fields.find((field) => field.apiName === name) ?? [],
    );
    const query = { viewId, page, perPage: PAGE_SIZE, ...queueSort(sort, columns) };
    const result = await service.list(module, query);
    return { id, columns, result, count: await service.count(module, { viewId }) };
  });
  return typeof loaded === "string" ? { id, problem: loaded } : loaded;
}

/** The count of every queue, one after another so that other requests get their turn between. */
export async function countMadeQueues(
  service: Pick<RecordService, "count">,
  mayView: MayView,
  queues: readonly WorkQueue[],
): Promise<Record<string, number | null>> {
  const known = new Map<string, number | null>();
  const counts: Record<string, number | null> = {};
  for (const { id, module, viewId } of queues) {
    // Queues on the same list view share one count.
    const key = JSON.stringify([module, viewId]);
    if (!known.has(key)) {
      await new Promise((resolve) => setImmediate(resolve));
      const count = mayView(module)
        ? await orProblem(() => service.count(module, { viewId }))
        : "module";
      known.set(key, typeof count === "number" ? count : null);
    }
    counts[id] = known.get(key) ?? null;
  }
  return counts;
}
