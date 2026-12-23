import { english } from "@/i18n/catalogs";
import type { RelatedListDefinition } from "../types";
import { AppointmentsCardBody, type BookableParent } from "./appointments-card";

/** The appointments of a customer or a service, with the window that books another one. */
export const appointmentsList = (
  parentModule: BookableParent,
  order: number,
): RelatedListDefinition => ({
  id: "appointments",
  title: english.metadata.relatedLists.appointments,
  moduleKey: "P2",
  order,
  targetId: "related-list-appointments",
  renderBody: ({ record, recordPath }) =>
    record ? (
      <AppointmentsCardBody parentModule={parentModule} record={record} recordPath={recordPath} />
    ) : undefined,
  emptyStateText: english.records.chrome.noRecords,
});
