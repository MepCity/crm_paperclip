import { linkOf } from "@/components/records/detail/linked-parties";
import { apiKeys } from "@/lib/api/client/query-keys";
import { dehydratePageQueries, pageReads } from "@/lib/api/page-prefetch";
import { assertPageRead } from "@/lib/api/page-record-service";
import { assertApiPermission } from "@/lib/api/server";
import { operations } from "@/lib/api/wire/operations";
import { getCanvas, recordDesignPermission } from "@/lib/canvas";
import type { ModulePage } from "../module-route";

export async function prefetchModuleRecord({ route, module, context }: ModulePage) {
  const { recordId, orgSlug } = route;
  if (!recordId) return undefined;
  const name = module.apiName;
  await assertPageRead(context, operations.record, { module: name, recordId });
  const reads = pageReads(context, name);
  const record = await reads.client.fetchQuery({
    queryKey: apiKeys.record(orgSlug, name, recordId),
    queryFn: () => reads.records.get(name, recordId),
  });
  // The existing gate redirects a converted lead to its contact.
  if (name === "Leads" && record.fields.Converted__s === true)
    return dehydratePageQueries(reads.client);

  const { linkedParties } = module.detail;
  const parties = linkedParties
    ? [linkedParties.company, linkedParties.contact].flatMap(
        (field) => linkOf(record.fields[field]) ?? [],
      )
    : [];
  await Promise.allSettled([
    reads.module(),
    reads.users(),
    // Each read checks its own right; one that is refused is left to the page.
    ...parties.map((link) =>
      reads.client.prefetchQuery({
        queryKey: apiKeys.record(orgSlug, link.module, link.id),
        queryFn: () => reads.records.get(link.module, link.id),
      }),
    ),
    reads.client.prefetchQuery({
      queryKey: apiKeys.recordCanvas(orgSlug, name),
      queryFn: async () => {
        await assertApiPermission(context, recordDesignPermission, {
          method: "GET",
          params: { module: name },
        });
        return getCanvas().recordDesign(context, name, null);
      },
    }),
  ]);
  return dehydratePageQueries(reads.client);
}
