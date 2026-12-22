import { useQueries } from "@tanstack/react-query";
import { useOrgSlug } from "@/lib/api/client/provider";
import { fetchRecordAttribution, type RecordAttributionResponse } from "@/modules/ads/api";
import { fetchRecordJourneys } from "@/modules/journeys/api";
import { fetchRecordWebformUsage } from "@/modules/webforms/api";

/** How each conditional card loads its entries; the keys are the card's own, so they share a cache.
 *  The fetchers are read on call, so a screen that replaces a module API can still import this. */
const SOURCES = {
  "webform-usage": {
    key: "record-webform-usage",
    fetch: (...args: Parameters<typeof fetchRecordWebformUsage>) =>
      fetchRecordWebformUsage(...args),
    used: (data: unknown) => (data as unknown[]).length > 0,
  },
  journeys: {
    key: "record-journeys",
    fetch: (...args: Parameters<typeof fetchRecordJourneys>) => fetchRecordJourneys(...args),
    used: (data: unknown) => (data as unknown[]).length > 0,
  },
  "ad-attribution": {
    key: "record-ad-attribution",
    fetch: (...args: Parameters<typeof fetchRecordAttribution>) => fetchRecordAttribution(...args),
    used: (data: unknown) => {
      const { attribution, options } = data as RecordAttributionResponse;
      return attribution !== null || (options?.campaigns.length ?? 0) > 0;
    },
  },
};

type SourceId = keyof typeof SOURCES;

/** The ids of the conditional related lists that have something to show for this record. */
export function useUsedLists(
  module: string,
  recordId: string,
  ids: readonly string[],
): ReadonlySet<string> {
  const orgSlug = useOrgSlug();
  const known = ids.filter((id): id is SourceId => Object.hasOwn(SOURCES, id));
  const results = useQueries({
    queries: known.map((id) => ({
      queryKey: [SOURCES[id].key, orgSlug, module, recordId],
      queryFn: (): Promise<unknown> => SOURCES[id].fetch(orgSlug, module, recordId),
      enabled: Boolean(orgSlug) && Boolean(recordId),
      retry: false,
    })),
  });
  return new Set(
    known.filter((id, index) => {
      const data = results[index]?.data;
      return data !== undefined && SOURCES[id].used(data);
    }),
  );
}
