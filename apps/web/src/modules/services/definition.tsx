import type { RecordData } from "@crm/core/records";
import { AVAILABILITY_TYPES, type ServiceStatus } from "@crm/core/records/booking";
import type { RecordCommand } from "@/components/records/detail/record-header";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { appointmentsList } from "../appointments/related-list";
import { documentLanguageText } from "../document-language-text";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import { attachmentsList, notesList } from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";
import { ServiceRetireDialog, ServiceUnavailableDialog } from "./service-dialogs";
import { DatesInput, DurationInput, TimingsInput } from "./service-inputs";

const { fields } = english.metadata;
const DAY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "Specific Date Range": ["Available_From", "Available_Till"],
  "Specific Date(s)": ["Available_Dates"],
  "Specific Day(s)": ["Available_Weekdays"],
};
const ALL_DAY_FIELDS = Object.values(DAY_FIELDS).flat();

type Actions = Parameters<NonNullable<ModuleScreenDefinition["detail"]["buildHeaderCommands"]>>[1];

/** Closing, retiring and bringing back are edits: they carry the id that hides without edit. */
export function serviceCommands(record: RecordData, actions: Actions): RecordCommand[] {
  const { editHref, save, confirm, dialog } = actions;
  const status = record.fields.Status as ServiceStatus;
  const closed = Boolean(record.fields.Unavailable_Till) && status === "Temporarily Unavailable";
  const retired = Boolean(record.fields.Not_In_Use_From);
  const items = [
    ...(closed || retired
      ? [
          {
            id: "reactivate",
            label: documentLanguageText("commerce.booking.reactivate"),
            onAction: () =>
              confirm({
                title: documentLanguageText("commerce.booking.reactivate"),
                message: documentLanguageText("commerce.booking.reactivateText", {
                  name: String(record.fields.Service_Name),
                }),
                confirmLabel: documentLanguageText("commerce.booking.reactivate"),
                onConfirm: () => save({ Unavailable_Till: null, Not_In_Use_From: null }),
              }),
          },
        ]
      : []),
    ...(closed || status === "Not in Use"
      ? []
      : [
          {
            id: "unavailable",
            label: documentLanguageText("commerce.booking.unavailable"),
            onAction: () =>
              dialog?.((close) => <ServiceUnavailableDialog record={record} onClose={close} />),
          },
        ]),
    ...(retired
      ? []
      : [
          {
            id: "retire",
            label: documentLanguageText("commerce.booking.retire"),
            onAction: () =>
              dialog?.((close) => <ServiceRetireDialog record={record} onClose={close} />),
          },
        ]),
  ];
  return [
    { id: "edit", label: english.common.actions.edit, variant: "secondary", href: editHref },
    {
      id: "service-state",
      label: documentLanguageText("metadata.sections.Availability"),
      variant: "secondary",
      menu: items,
    },
  ];
}

/** Built on first use: the shared cards import the registry, which imports this file. */
export const servicesScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    apiName: "Services__s",
    navigation: { id: "services", icon: Icons.userRound },
    title: { field: "Service_Name", label: fields.Service_Name },
    searchColumns: ["Service_Name", "Duration", "Price", "Status", "Owner"],
    sortFieldLabels: [
      "Created Time",
      "Duration (Minutes)",
      "Modified Time",
      "Price",
      "Service Name",
      "Service Owner",
    ],
    empty: english.commerce.booking.services,
    presentations: ["table"],
    form: {
      inputs: {
        Duration: DurationInput,
        Available_Dates: DatesInput,
        Custom_Timings: TimingsInput,
      },
      dynamic: ({ Availability_Type: days, Available_Timings: times }) => {
        const shown = DAY_FIELDS[String(days)] ?? [];
        const custom = times === "Custom Time";
        return {
          hidden: [
            ...ALL_DAY_FIELDS.filter((name) => !shown.includes(name)),
            ...(custom ? [] : ["Custom_Timings"]),
          ],
          required: Object.fromEntries(
            [...shown, ...(custom ? ["Custom_Timings"] : [])].map((name) => [name, true]),
          ),
        };
      },
      omitted: [...INVENTORY_OMITTED_FIELDS],
      currency: "Price",
      defaultValues: {
        Duration: 30,
        Location: "Business Address",
        Availability_Type: AVAILABILITY_TYPES[0],
        Available_Timings: "Same as Business Hours",
      },
    },
    businessCard: ["Status", "Duration", "Price", "Members"],
    notInline: [
      "Duration",
      "Members",
      "Availability_Type",
      "Available_Timings",
      "Custom_Timings",
      "Unavailable_From",
      "Unavailable_Till",
      "Not_In_Use_From",
      ...ALL_DAY_FIELDS,
    ],
    headerCommands: serviceCommands,
    relatedLists: [
      notesList("Services__s"),
      appointmentsList("Services__s", 2),
      attachmentsList("Services__s", 3),
    ],
  });
