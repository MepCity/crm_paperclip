import type { FormRules } from "@/components/records/form/form-model";
import { dateTimePartsToIso, isoToDateTimeParts } from "@/lib/records/datetime-parts";
import { INVENTORY_OMITTED_FIELDS } from "../inventory/definition";
import { LocationInput, MemberInput, StartTimeInput } from "./appointment-inputs";

/** Today at noon, as the reference window opens. */
export const defaultStart = (timeZone: string, now: Date = new Date()) =>
  dateTimePartsToIso(
    { date: isoToDateTimeParts(now.toISOString(), timeZone).date, time: "12:00" },
    timeZone,
  );

const isAccount = (value: unknown) => (value as { module?: string } | null)?.module === "Accounts";

/**
 * Service, member and start are chosen once: the member changes with Change Owner and the start
 * with Reschedule, which asks why. The state changes with its own actions.
 */
export const appointmentsFormRules: Omit<FormRules, "owner"> & { owner: string } = {
  // The member is not whoever fills in the form; the booking rules find a free one.
  owner: "Created_By",
  initialFocus: "Appointment_For",
  inputs: {
    Owner: MemberInput,
    Appointment_Start_Time: StartTimeInput,
    Location: LocationInput,
  },
  viewOverrides: {
    Status: { create: false },
    Owner: { edit: false },
    Service_Name: { edit: false },
    Appointment_Start_Time: { edit: false },
  },
  dynamic: ({ Appointment_For, Location }) => ({
    hidden: [
      ...(isAccount(Appointment_For) ? [] : ["Contact_Name"]),
      ...(Location === "Client Address" ? [] : ["Address"]),
    ],
  }),
  lookupFills: { Service_Name: ({ fields }) => serviceFill(fields) },
  replacingFills: ["Service_Name"],
  omitted: INVENTORY_OMITTED_FIELDS,
  fallbackColumns: {
    "Appointment Information": [
      ["Appointment_For", "Contact_Name", "Service_Name", "Owner", "Location"],
      ["Appointment_Name", "Appointment_Start_Time", "Remind_At"],
    ],
  },
  defaultValues: (_metadata, { timeZone, now }) => ({
    Appointment_Start_Time: defaultStart(timeZone, now),
  }),
};

/** A new service brings its place and may have other members. */
export function serviceFill(fields: Readonly<Record<string, unknown>>) {
  const place = fields.Location;
  return {
    Owner: null,
    Location: place === "Business and Client Address" ? "Business Address" : String(place ?? ""),
  };
}
