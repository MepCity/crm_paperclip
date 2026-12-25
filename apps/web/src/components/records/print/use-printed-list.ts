import type { FieldDefinition, ListQuery } from "@crm/core/records";
import { useEffect, useMemo, useState } from "react";
import { useModule, useRecordList, useView, useViews } from "@/lib/api/client/hooks";
import type { ModuleScreenDefinition } from "@/modules/types";
import { readPrintListQuery } from "./print-list-handoff";

const FALLBACK_PER_PAGE = 30;

/** The records of the list the print page was opened from, with the columns the person sees. */
export function usePrintedList(
  orgSlug: string,
  definition: ModuleScreenDefinition,
  routeViewId?: string,
) {
  const moduleApiName = definition.apiName;
  const viewsQuery = useViews(moduleApiName);
  const viewId = routeViewId ?? viewsQuery.data?.find((view) => view.isDefault)?.id ?? "";
  const viewQuery = useView(moduleApiName, viewId);
  const moduleQuery = useModule(moduleApiName);
  const [handoff, setHandoff] = useState<ListQuery | null | undefined>(undefined);

  useEffect(() => {
    if (viewId) setHandoff(readPrintListQuery(orgSlug, moduleApiName, viewId));
  }, [orgSlug, moduleApiName, viewId]);

  const columnApiNames = viewQuery.data?.columns ?? [];
  const query = useMemo((): ListQuery | null => {
    if (!viewId || handoff === undefined || columnApiNames.length === 0) return null;
    return handoff ?? { viewId, page: 1, perPage: FALLBACK_PER_PAGE, fields: [...columnApiNames] };
  }, [viewId, handoff, columnApiNames]);

  const list = useRecordList(
    moduleApiName,
    query ?? { viewId: viewId || "pending", page: 1, perPage: FALLBACK_PER_PAGE, fields: [] },
    { enabled: query !== null },
  );

  if (viewsQuery.isError) throw viewsQuery.error;
  if (viewQuery.isError) throw viewQuery.error;
  if (moduleQuery.isError) throw moduleQuery.error;
  if (list.isError) throw list.error;
  if (!moduleQuery.data || !viewQuery.data || !list.data) return null;

  const byName = new Map(moduleQuery.data.fields.map((field) => [field.apiName, field]));
  return {
    view: viewQuery.data,
    // The list hands over the columns the person sees, which may differ from the view's own.
    columns: (handoff?.fields ?? columnApiNames)
      .map((apiName) => byName.get(apiName))
      .filter((field): field is FieldDefinition => field !== undefined),
    records: list.data.records,
  };
}
