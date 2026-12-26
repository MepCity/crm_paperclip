"use server";

import { BookingError, changeBookingForm } from "@crm/core/calendar-booking";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import { requireOrgContext } from "@/lib/session";
import { bookingPermission } from "./booking-access";

const commandSchema = z.union([
  z.strictObject({ action: z.literal("save"), id: z.uuid().optional(), config: z.unknown() }),
  z.strictObject({
    action: z.enum(["activate", "deactivate", "delete", "duplicate"]),
    id: z.uuid(),
  }),
]);

export async function saveCalendarBooking(orgSlug: string, command: unknown) {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, bookingPermission);
  const parsed = commandSchema.safeParse(command);
  if (!parsed.success) return { error: "invalid" };
  try {
    await changeBookingForm(ctx, parsed.data);
  } catch (error) {
    if (error instanceof BookingError) return { error: error.code, field: error.field };
    return { error: "invalid" };
  }
  revalidatePath(`/crm/${orgSlug}/settings/booking`);
  revalidatePath(`/crm/${orgSlug}/settings/calendar-booking`);
  return {};
}
