import type { ListQuery, ListResult } from "@crm/core/records";
import type { ClientRecordService } from "./http-record-service";

/** What the server takes in one request (`MAX_LISTS`). */
const AT_ONCE = 50;

interface Waiting {
  module: string;
  query: ListQuery;
  resolve: (result: ListResult) => void;
  reject: (error: unknown) => void;
}
const waiting = new WeakMap<ClientRecordService, Waiting[]>();

/**
 * Reads a list together with the others asked for at the same moment that differ from it in their
 * filters only: the columns of a board become one request. Each keeps its own answer.
 */
export function listTogether(
  service: ClientRecordService,
  module: string,
  query: ListQuery,
): Promise<ListResult> {
  if (!service.listTogether) return service.list(module, query);
  return new Promise((resolve, reject) => {
    const one = { module, query, resolve, reject };
    const others = waiting.get(service);
    if (others) others.push(one);
    else {
      waiting.set(service, [one]);
      queueMicrotask(() => send(service));
    }
  });
}

function send(service: ClientRecordService): void {
  const groups = new Map<string, Waiting[]>();
  for (const one of waiting.get(service) ?? []) {
    const { filters: _, ...common } = one.query;
    const key = JSON.stringify([one.module, common]);
    const group = groups.get(key);
    if (group) group.push(one);
    else groups.set(key, [one]);
  }
  waiting.delete(service);
  for (const group of groups.values())
    for (let start = 0; start < group.length; start += AT_ONCE)
      void answer(service, group.slice(start, start + AT_ONCE));
}

async function answer(service: ClientRecordService, group: readonly Waiting[]): Promise<void> {
  const [first] = group;
  if (!first) return;
  try {
    const results =
      group.length > 1 && service.listTogether
        ? await service.listTogether(
            first.module,
            group.map(({ query }) => query),
          )
        : [await service.list(first.module, first.query)];
    for (const [index, { resolve }] of group.entries()) resolve(results[index] as ListResult);
  } catch (error) {
    for (const { reject } of group) reject(error);
  }
}
