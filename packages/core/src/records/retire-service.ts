import { errorText, ValidationError } from "../errors";
import { APPOINTMENTS, CHANGE_REASONS, SERVICES } from "./booking";
import type { RecordData, RecordId, RecordService } from "./contract";

export interface RetireServiceInput {
  /** The first moment the service is no longer in use. */
  from: string;
  /** What happens to appointments booked from then on. */
  pending: "keep" | "cancel";
  reason?: string;
  note?: string;
}

/**
 * Takes a service out of use, together with the appointments that were to follow when asked for.
 * All of it is kept or none: a member who may not cancel one of them gets a refusal, not a rest.
 */
export async function retireService(
  records: RecordService,
  id: RecordId,
  input: RetireServiceInput,
): Promise<{ record: RecordData; cancelled: number }> {
  const required = [errorText("requiredField", "This field is required.")];
  const cancel = input.pending === "cancel";
  const missing = {
    ...(Number.isFinite(Date.parse(input.from)) ? {} : { Not_In_Use_From: required }),
    ...(cancel && !(CHANGE_REASONS as readonly unknown[]).includes(input.reason)
      ? { Cancellation_Reason: required }
      : {}),
    ...(cancel && !input.note?.trim() ? { Cancellation_Note: required } : {}),
  };
  if (Object.keys(missing).length) throw new ValidationError(missing);
  const run = async () => {
    const pending = cancel ? ((await records.pendingAppointments?.(id, input.from)) ?? []) : [];
    const record = await records.update(SERVICES, id, { Not_In_Use_From: input.from });
    for (const appointment of pending)
      await records.update(APPOINTMENTS, appointment, {
        Status: "Cancelled",
        Cancellation_Reason: input.reason ?? null,
        Cancellation_Note: input.note ?? null,
      });
    return { record, cancelled: pending.length };
  };
  return records.atomically ? records.atomically(run) : run();
}
