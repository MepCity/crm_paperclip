import { cookies } from "next/headers";
import {
  chosenPresentation,
  LIST_PRESENTATIONS,
} from "@/components/records/presentations/presentation";
import { apiKeys } from "@/lib/api/client/query-keys";
import { dehydratePageQueries, pageReads } from "@/lib/api/page-prefetch";
import { assertPageRead } from "@/lib/api/page-record-service";
import { operations } from "@/lib/api/wire/operations";
import {
  isFixedView,
  landingViewId,
  listColumnNames,
  listPageQuery,
} from "@/lib/records/list-page-query";
import { parseListSearchParams, withSavedSort } from "@/lib/records/list-search-params";
import { resolveSortFieldLabels } from "@/lib/records/sort-fields";
import { LIST_CANVAS_COOKIE, usesPlainTable } from "../canvas/list/choice-cookie";
import { type ModulePage, routeSearchParams } from "../module-route";

export async function prefetchModuleList({ route, module, context, query }: ModulePage) {
  const params = routeSearchParams(query);
  const reads = pageReads(context, module.apiName);
  // Preserve the 404 on a named view. Failures in optional reads below are left to the client.
  const namedView = route.viewId ? await reads.view(route.viewId) : undefined;
  await assertPageRead(context, operations.bulk, { module: module.apiName });
  // A filter key identifies criteria kept in this browser tab's session storage.
  if (params.get("filter")) return undefined;
  if (
    !usesPlainTable(
      (await cookies()).get(LIST_CANVAS_COOKIE)?.value,
      context.userId,
      module.apiName,
    )
  )
    return undefined;
  try {
    const { resolveModuleScreenByApiName } = await import("../registry");
    const config = resolveModuleScreenByApiName(module.apiName)?.list;
    if (!config) return undefined;
    const views = await reads.views();
    const id = namedView?.id ?? landingViewId(views);
    if (!id) return undefined;
    const summary = views.find((item) => item.id === id);
    const settings = summary?.settings ?? views[0]?.settings;
    if (
      chosenPresentation({
        requested: params.get("presentation"),
        saved: settings?.presentation ?? "",
        fallback: config.defaultPresentation ?? "table",
        offered: config.presentations ?? LIST_PRESENTATIONS,
      }) !== "table"
    )
      return undefined;
    const [metadata, view] = await Promise.all([reads.module(), namedView ?? reads.view(id)]);
    const fixed = isFixedView(summary);
    const savedSort = fixed ? null : summary?.userSort;
    const state = withSavedSort(
      parseListSearchParams(params, settings?.perPage),
      savedSort ? `${savedSort.field}:${savedSort.order}` : "",
    );
    const list = listPageQuery({
      viewId: id,
      columns: listColumnNames(view, summary?.settings?.columns, fixed, metadata.fields),
      metadata,
      config,
      state,
      eligibleSortFields: new Set(
        resolveSortFieldLabels(config, metadata.fields).map(({ apiName }) => apiName),
      ),
    });
    if (!list) return undefined;
    const { orgSlug } = context;
    await Promise.all([
      reads.client.fetchQuery({
        queryKey: apiKeys.list(orgSlug, module.apiName, list),
        queryFn: () => reads.records.list(module.apiName, list),
      }),
      reads.client.prefetchQuery({
        queryKey: apiKeys.count(orgSlug, module.apiName, { viewId: id }),
        queryFn: () => reads.records.count(module.apiName, { viewId: id }),
      }),
      reads.users(),
    ]);
    return dehydratePageQueries(reads.client);
  } catch {
    return undefined;
  }
}
