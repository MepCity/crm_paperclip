import type { RoutePermission } from "@/lib/access/route-permission";

export const bookingPermission = {
  anyOf: [
    { admin: "manageCalendarBooking" },
    { module: "Meetings", action: "create" },
    { module: "Calls", action: "create" },
  ],
} as const satisfies RoutePermission;
