/**
 * System fields a layout carries but the record page does not paint as rows: tags sit in the
 * header, the audit times sit under Created By and Modified By, and the rest never show.
 */
const UNPAINTED = new Set([
  "Tag",
  "Created_Time",
  "Modified_Time",
  "Last_Activity_Time",
  "id",
  "Connected_To__s",
  "Unsubscribed_Mode",
  "Unsubscribed_Time",
]);

export function isUnpaintedDetailField(apiName: string): boolean {
  return UNPAINTED.has(apiName) || apiName.endsWith("Coordinates");
}
