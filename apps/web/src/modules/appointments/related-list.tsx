"use client";

import type { ModuleApiName, RecordData } from "@crm/core/records";
import { APPOINTMENTS } from "@crm/core/records/booking";
import { useState } from "react";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { Button } from "@/components/ui/button";
import { english } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModulePermission } from "@/lib/access";
import { useRefreshModuleListData } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { useCurrentUserId } from "@/lib/preferences";
import type { RelatedListDefinition } from "../types";
import { AppointmentInformationDialog } from "./appointment-information-dialog";

export type BookableModule = "Leads" | "Contacts" | "Accounts" | "Vendors";
const NAME_FIELDS = {
  Leads: "Full_Name",
  Contacts: "Full_Name",
  Accounts: "Account_Name",
  Vendors: "Vendor_Name",
  Services__s: "Service_Name",
} as const;

function AppointmentsCardBody({
  parentModule,
  record,
  recordPath,
}: {
  parentModule: keyof typeof NAME_FIELDS;
  record: RecordData;
  recordPath: (module: ModuleApiName, id: string) => string;
}) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const userId = useCurrentUserId() ?? "";
  const mayBook = useModulePermission(APPOINTMENTS, "create");
  const refresh = useRefreshModuleListData(APPOINTMENTS);
  const [open, setOpen] = useState(false);
  const link = parentModule === "Services__s" ? "Service_Name" : "Appointment_For";
  const name = record.fields[NAME_FIELDS[parentModule]];
  return (
    <>
      {mayBook ? (
        <div className="flex justify-end px-2 pb-2">
          <Button variant="secondary" size="compact" onPress={() => setOpen(true)}>
            {t("commerce.booking.book")}
          </Button>
        </div>
      ) : null}
      <RelatedCasesCardBody
        module={APPOINTMENTS}
        columns={[
          "Appointment_Name",
          parentModule === "Services__s" ? "Appointment_For" : "Service_Name",
          "Appointment_Start_Time",
          "Status",
          "Owner",
        ]}
        titleField="Appointment_Name"
        managerRecord={record}
        filterField={link}
        caseRecordPath={(id) => recordPath(APPOINTMENTS, id)}
      />
      {open ? (
        <AppointmentInformationDialog
          orgSlug={orgSlug}
          currentUserId={userId}
          initialValues={{
            [link]: {
              module: parentModule,
              id: record.id,
              ...(typeof name === "string" ? { name } : {}),
            },
          }}
          onCreated={refresh}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The appointments of a customer or a service, with the window that books another one. */
export const appointmentsList = (
  parentModule: keyof typeof NAME_FIELDS,
  order: number,
): RelatedListDefinition => ({
  id: "appointments",
  title: english.metadata.relatedLists.appointments,
  moduleKey: "P2",
  order,
  targetId: "related-list-appointments",
  linkedModule: undefined,
  renderBody: ({ record, recordPath }) =>
    record ? (
      <AppointmentsCardBody parentModule={parentModule} record={record} recordPath={recordPath} />
    ) : undefined,
  emptyStateText: english.records.chrome.noRecords,
});
