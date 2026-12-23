"use client";

import type { BookingSettings, BookingSlot } from "@crm/core/records/booking";
import { useQuery } from "@tanstack/react-query";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";

/** Preferences and the opening hours that apply to every booking. */
export function useBookingSettings() {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<BookingSettings | null>({
    queryKey: ["booking-settings", orgSlug],
    queryFn: async () => (await service.bookingSettings?.()) ?? null,
  });
}

/** Free times of a service in `[from, to)`; never kept, others book at the same time. */
export function useBookingTimes(
  serviceId: string | undefined,
  range: { from: string; to: string } | null,
  exceptId?: string,
) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<readonly BookingSlot[]>({
    queryKey: ["booking-times", orgSlug, serviceId, range?.from, range?.to, exceptId],
    queryFn: async () =>
      (await service.bookingTimes?.(serviceId ?? "", {
        from: range?.from ?? "",
        to: range?.to ?? "",
        exceptId,
      })) ?? [],
    enabled: Boolean(serviceId && range && service.bookingTimes),
    staleTime: 0,
    gcTime: 0,
  });
}
