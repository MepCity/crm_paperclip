"use client";

import type { ModuleApiName, RecordData } from "@crm/core/records";
import { ActivityCategoriesCardBody } from "@/components/records/detail/activity-categories-card-body";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { usePrintContent } from "@/lib/records/print-content";
import { UiText } from "@/lib/records/ui-text";
import { useParentActivities } from "@/lib/records/use-parent-activities";
import {
  AddedActivityFields,
  ChronologicalActivities,
  TabbedActivities,
} from "./activity-list-views";
import { useActivityView } from "./activity-view";

export interface ParentActivitiesCardBodyProps {
  parentModule: ModuleApiName;
  parentRecord: RecordData;
  variant: "open" | "closed";
  recordPath: (module: ModuleApiName, id: string) => string;
}

export function ParentActivitiesCardBody({
  parentModule,
  parentRecord,
  variant,
  recordPath,
}: ParentActivitiesCardBodyProps) {
  const printing = usePrintContent();
  const activities = useParentActivities(parentModule, parentRecord.id, recordPath);
  useReportRelatedCount(
    activities.isLoading
      ? undefined
      : variant === "open"
        ? activities.openCount
        : activities.closedCount,
    activities.isError,
  );
  const [view] = useActivityView(variant);
  if (activities.isError) return <RelatedRecordsListError />;
  if (activities.isLoading) {
    return (
      <div role="status" data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>
    );
  }
  const categories = variant === "open" ? activities.open : activities.closed;
  if (view === "chronological")
    return <ChronologicalActivities variant={variant} categories={categories} />;
  if (view === "tab" && !printing)
    return <TabbedActivities variant={variant} categories={categories} />;
  return (
    <ActivityCategoriesCardBody
      variant={variant}
      categories={categories}
      addedFields={(kind, row) => <AddedActivityFields variant={variant} kind={kind} row={row} />}
    />
  );
}
