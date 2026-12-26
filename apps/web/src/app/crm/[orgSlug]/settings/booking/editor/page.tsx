import { getAccessSnapshot } from "@crm/core/access";
import {
  bookingEditorOptions,
  bookingRights,
  listBookingSettings,
} from "@crm/core/calendar-booking";
import { bookingKinds, defaultBookingConfig } from "@crm/core/calendar-booking/model";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/session";
import { BookingEditor } from "@/modules/calendar-booking/booking-editor";

export default async function BookingEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ kind?: string; team?: string; id?: string }>;
}) {
  const { orgSlug } = await params;
  const input = await searchParams;
  const ctx = await requireOrgContext(orgSlug);
  const rights = bookingRights(await getAccessSnapshot(ctx));
  if (!rights.team && !rights.meeting && !rights.call) notFound();
  const existing = input.id
    ? (await listBookingSettings(ctx)).forms.find(({ id }) => id === input.id)
    : null;
  if (input.id && !existing) notFound();
  const kind =
    existing?.config.kind ?? bookingKinds.find((key) => key === input.kind) ?? "appointment";
  const team = existing?.config.team ?? (kind === "appointment" || input.team === "1");
  if (team ? !rights.team : kind === "appointment" || !rights[kind]) notFound();
  const options = await bookingEditorOptions(ctx, kind, team);
  return (
    <BookingEditor
      orgSlug={orgSlug}
      id={existing?.id}
      initial={existing?.config ?? defaultBookingConfig(kind, team)}
      {...options}
    />
  );
}
