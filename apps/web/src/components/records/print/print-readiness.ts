import { ForbiddenError, NotFoundError } from "@crm/core/errors";
import { type QueryCache, useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, useSyncExternalStore } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { PrintLoad } from "@/lib/records/print-content";

/** Whether something could not be loaded; what is gone or closed to the reader is no failure. */
const failed = (cache: QueryCache) =>
  cache
    .findAll({ type: "active" })
    .some(
      ({ state: { status, data, error }, meta }) =>
        status === "error" &&
        data === undefined &&
        meta?.onPaper !== false &&
        !(error instanceof NotFoundError) &&
        !(error instanceof ForbiddenError),
    );

/** For a page that loads its lists by itself: it is printed whole or not at all. */
export function usePrintReadiness() {
  const t = useUiTranslations();
  const cache = useQueryClient().getQueryCache();
  const fetching = useIsFetching() > 0;
  const incomplete = useSyncExternalStore(
    (changed) => cache.subscribe(changed),
    () => failed(cache),
    () => false,
  );
  const [loads, setLoads] = useState<ReadonlyMap<string, PrintLoad>>(new Map());
  const report = useCallback(
    (id: string, load: PrintLoad) =>
      setLoads((before) =>
        (before.get(id) ?? "ready") === load ? before : new Map(before).set(id, load),
      ),
    [],
  );
  const own = [...loads.values()];
  const loading = fetching || own.includes("loading");
  const problem = !loading && (incomplete || own.includes("error"));
  return {
    /** For `PrintLoads`, around the lists. */
    report,
    toolbar: {
      disabled: loading || problem,
      problem: problem ? t("recordUi.detail.loadRecordsFailed") : undefined,
    },
  };
}
