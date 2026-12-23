import type {
  FieldValue,
  ModuleApiName,
  ModuleRecordReference,
  RecordData,
} from "@crm/core/records";
import { APPOINTMENTS } from "@crm/core/records/booking";
import { isMadeModule, MADE_NAME_FIELD } from "@crm/core/records/made-modules";
import { english } from "@/i18n/catalogs";
import { moduleCreatePath } from "@/lib/crm-paths";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";

export type ActivityModule = "Tasks" | "Meetings" | "Calls" | "Appointments";

export const ACTIVITY_ADD_NEW_ENTRIES: readonly {
  module: Exclude<ActivityModule, "Appointments">;
  label: string;
}[] = [
  { module: "Tasks", label: english.metadata.modules.Tasks.singular },
  { module: "Meetings", label: english.metadata.modules.Meetings.singular },
  { module: "Calls", label: english.metadata.modules.Calls.singular },
];

function ref(module: ModuleApiName, id: string, name: unknown): ModuleRecordReference {
  return { module, id, ...(typeof name === "string" && name ? { name } : {}) };
}

function accountOf(fields: RecordData["fields"]): ModuleRecordReference | null {
  const value = fields.Account_Name as FieldValue | undefined;
  if (typeof value !== "object" || value === null || !("id" in value)) return null;
  const id = (value as ModuleRecordReference).id;
  if (typeof id !== "string" || id.length === 0) return null;
  return ref("Accounts", id, (value as ModuleRecordReference).name);
}

/** Who an appointment can be made for from the activity cards of a record. */
export const APPOINTMENT_ENTRY = {
  module: "Appointments",
  label: english.metadata.modules.Appointments__s.singular,
} as const;

/**
 * Provisional rule (MEP-950): the reference Add New menu was never invoked. Leads and Contacts
 * fill Who; Accounts and Deals fill What (Related To); a Contact also fills its Account as What.
 */
export function activityPrefillFields(
  parentModule: ModuleApiName,
  parent: Pick<RecordData, "id" | "fields">,
): Record<string, FieldValue> {
  const f = parent.fields;
  switch (parentModule) {
    case "Leads":
      return { Who_Id: ref("Leads", parent.id, f.Full_Name ?? f.Last_Name) };
    case "Contacts": {
      const account = accountOf(f);
      return {
        Who_Id: ref("Contacts", parent.id, f.Full_Name ?? f.Last_Name),
        ...(account ? { What_Id: account } : {}),
      };
    }
    case "Accounts":
      return { What_Id: ref("Accounts", parent.id, f.Account_Name) };
    case "Deals":
      return { What_Id: ref("Deals", parent.id, f.Deal_Name) };
    case "Campaigns":
      return { What_Id: ref("Campaigns", parent.id, f.Campaign_Name) };
    case "Quotes":
    case "Invoices":
      return { What_Id: ref(parentModule, parent.id, f.Subject) };
    default:
      return isMadeModule(parentModule)
        ? { What_Id: ref(parentModule, parent.id, f[MADE_NAME_FIELD]) }
        : {};
  }
}

export function openActivityCreate(
  orgSlug: string,
  activity: ActivityModule,
  parentModule: ModuleApiName,
  parent: Pick<RecordData, "id" | "fields">,
  navigate: (path: string) => void,
  returnTo?: string,
): void {
  writeRecordCreatePrefill(orgSlug, {
    // The form reads the values under its own module name.
    module: activity === "Appointments" ? APPOINTMENTS : activity,
    fields:
      activity === "Appointments"
        ? {
            Appointment_For: ref(
              parentModule,
              parent.id,
              parent.fields.Full_Name ?? parent.fields.Account_Name ?? parent.fields.Vendor_Name,
            ),
          }
        : activityPrefillFields(parentModule, parent),
    ...(returnTo ? { returnTo } : {}),
  });
  navigate(moduleCreatePath(orgSlug, activity));
}
