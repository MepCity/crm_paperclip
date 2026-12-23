import type { FieldValue, RecordData } from "../../contract";
import { fixtureServiceId } from "../services/seed";
import { appointmentsMetadata } from "./metadata";

export const fixtureAppointmentId = (index: number) => String(430000000000000000n + BigInt(index));
export const fullName = (fields: Readonly<Record<string, FieldValue>>) =>
  String(fields.Appointment_Name ?? "");

/** One a day around today for the first service, with a completed and a cancelled one. */
export function generateFixtureAppointments(now: Date): RecordData[] {
  return Array.from({ length: 6 }, (_, index) => {
    const id = fixtureAppointmentId(index);
    const stamp = now.toISOString();
    const start = Date.parse(`${stamp.slice(0, 10)}T08:00:00.000Z`) + (index - 2) * 86_400_000;
    const fields: Record<string, FieldValue> = Object.fromEntries(
      appointmentsMetadata.fields.map((field) => [field.apiName, null]),
    );
    Object.assign(fields, {
      id,
      Appointment_Name: `Appointment ${index + 1}`,
      Appointment_For: { module: "Contacts", id: String(300000000000000000n + BigInt(index)) },
      Service_Name: { module: "Services__s", id: fixtureServiceId(0) },
      Appointment_Start_Time: new Date(start).toISOString(),
      Appointment_End_Time: new Date(start + 30 * 60_000).toISOString(),
      Duration: 30,
      Location: "Business Address",
      Status: index === 0 ? "Completed" : index === 5 ? "Cancelled" : "Scheduled",
      Completed_Time: index === 0 ? stamp : null,
      Cancelled_Time: index === 5 ? stamp : null,
      Rescheduled_Count: 0,
      Reschedule_History: [],
      Created_Time: stamp,
      Modified_Time: stamp,
      Locked__s: index === 5,
    });
    return { id, fields };
  });
}
