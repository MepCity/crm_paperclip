import type { ModuleApiName } from "@crm/core/records";
import { dehydrate, QueryClient } from "@tanstack/react-query";
import { apiKeys } from "./client/query-keys";
import { createPageRecordService } from "./page-record-service";

/** The record decoder uses null-prototype field maps. The page carries plain JSON data. */
export const dehydratePageQueries = (client: QueryClient) =>
  dehydrate(client, { serializeData: (data) => JSON.parse(JSON.stringify(data)) });

export function pageReads(
  ctx: Parameters<typeof createPageRecordService>[0],
  module: ModuleApiName,
) {
  const records = createPageRecordService(ctx);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const org = ctx.orgSlug;
  return {
    client,
    records,
    module: () =>
      client.fetchQuery({
        queryKey: apiKeys.module(org, module),
        queryFn: () => records.getModuleProjection(module),
      }),
    users: () =>
      client.prefetchQuery({
        queryKey: apiKeys.users(org),
        queryFn: () => records.listUsers(),
      }),
    views: () =>
      client.fetchQuery({
        queryKey: apiKeys.views(org, module),
        queryFn: () => records.listViewSummaries(module),
      }),
    view: (id: string) =>
      client.fetchQuery({
        queryKey: apiKeys.view(org, module, id),
        queryFn: () => records.getView(module, id),
      }),
  };
}
