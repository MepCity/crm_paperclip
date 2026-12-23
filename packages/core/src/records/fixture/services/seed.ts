import type { FieldValue, RecordData } from "../../contract";
import { servicesMetadata } from "./metadata";

export const fixtureServiceId = (index: number) => String(420000000000000000n + BigInt(index));
export const fullName = (fields: Readonly<Record<string, FieldValue>>) =>
  String(fields.Service_Name ?? "");

/** Offered all week by nobody until `afterSeed` names the member who owns the records. */
export function generateFixtureServices(now: Date): RecordData[] {
  return Array.from({ length: 4 }, (_, index) => {
    const id = fixtureServiceId(index);
    const stamp = now.toISOString();
    const fields: Record<string, FieldValue> = Object.fromEntries(
      servicesMetadata.fields.map((field) => [field.apiName, null]),
    );
    Object.assign(fields, {
      id,
      Service_Name: `Service ${index + 1}`,
      Duration: [30, 60, 90, 120][index] ?? 30,
      Location: ["Business Address", "Client Address", "Business and Client Address"][index % 3],
      Members: [],
      Availability_Type: "Every Business Day",
      Available_Timings: "Same as Business Hours",
      Price: 100 * (index + 1),
      Tax: [],
      Job_Sheet_Required: false,
      Not_In_Use_From: index === 3 ? stamp : null,
      Created_Time: stamp,
      Modified_Time: stamp,
      Locked__s: index === 1,
    });
    return { id, fields };
  });
}
