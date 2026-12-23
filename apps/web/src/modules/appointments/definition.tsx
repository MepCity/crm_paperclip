import type { RecordData } from "@crm/core/records";
import type { RecordCommand } from "@/components/records/detail/record-header";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { documentLanguageText } from "../document-language-text";
import { inventoryScreenDefinition } from "../inventory/definition";
import { attachmentsList, notesList } from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";
import {
  APPOINTMENT_ACTION_LABELS,
  AppointmentDialog,
  appointmentActions,
} from "./appointment-dialogs";
import { AppointmentInformationDialog } from "./appointment-information-dialog";
import { appointmentsFormRules } from "./form-rules";
import { rescheduleHistorySection } from "./reschedule-history";

type Actions = Parameters<NonNullable<ModuleScreenDefinition["detail"]["buildHeaderCommands"]>>[1];

export function appointmentCommands(
  record: RecordData,
  { editHref, dialog }: Actions,
): RecordCommand[] {
  const actions = appointmentActions(record);
  const over = actions.length === 0;
  return [
    ...actions.map(
      (action): RecordCommand => ({
        id: `appointment-${action}`,
        label: documentLanguageText(APPOINTMENT_ACTION_LABELS[action]),
        variant: action === "complete" ? "primary" : "secondary",
        onPress: () =>
          dialog?.((close) => (
            <AppointmentDialog record={record} action={action} onClose={close} />
          )),
      }),
    ),
    // A completed or cancelled appointment stays as it was.
    ...(over
      ? []
      : [
          {
            id: "edit",
            label: english.common.actions.edit,
            variant: "secondary",
            href: editHref,
          } as const,
        ]),
  ];
}

/** Built on first use: the shared cards import the registry, which imports this file. */
export const appointmentsScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    apiName: "Appointments__s",
    navigation: { id: "appointments", icon: Icons.clock },
    title: {
      field: "Appointment_Name",
      label: english.metadata.fields.Appointment_Name,
    },
    searchColumns: [
      "Appointment_Name",
      "Service_Name",
      "Appointment_Start_Time",
      "Status",
      "Owner",
    ],
    sortFieldLabels: [
      "Appointment Name",
      "Created Time",
      "End Time",
      "Member",
      "Modified Time",
      "Start Time",
    ],
    massActions: true,
    empty: english.commerce.booking.appointments,
    quickCreate: (props) => <AppointmentInformationDialog {...props} />,
    form: appointmentsFormRules,
    businessCard: ["Status", "Appointment_For", "Service_Name", "Appointment_Start_Time", "Owner"],
    notInline: [
      "Owner",
      "Status",
      "Service_Name",
      "Appointment_Start_Time",
      "Location",
      "Contact_Name",
      "Job_Sheet",
      "Reschedule_Reason",
      "Reschedule_Note",
      "Cancellation_Reason",
      "Cancellation_Note",
    ],
    headerCommands: appointmentCommands,
    extraSections: rescheduleHistorySection,
    relatedLists: [notesList("Appointments__s"), attachmentsList("Appointments__s", 2)],
  });
