import type { BookingKind } from "@crm/core/calendar-booking/model";

export const bookingText = {
  appointment: {
    create: "settings.calendarBooking.createAppointment",
    edit: "settings.calendarBooking.editAppointment",
    scheduling: "settings.calendarBooking.schedulingAppointment",
    fields: "settings.calendarBooking.fieldsAppointment",
    add: "settings.calendarBooking.addAppointment",
    booked: "settings.calendarBooking.bookedAppointment",
    cancelled: "settings.calendarBooking.cancelledAppointment",
  },
  meeting: {
    create: "settings.calendarBooking.createMeeting",
    edit: "settings.calendarBooking.editMeeting",
    scheduling: "settings.calendarBooking.schedulingMeeting",
    fields: "settings.calendarBooking.fieldsMeeting",
    add: "settings.calendarBooking.addMeeting",
    booked: "settings.calendarBooking.bookedMeeting",
    cancelled: "settings.calendarBooking.cancelledMeeting",
  },
  call: {
    create: "settings.calendarBooking.createCall",
    edit: "settings.calendarBooking.editCall",
    scheduling: "settings.calendarBooking.schedulingCall",
    fields: "settings.calendarBooking.fieldsCall",
    add: "settings.calendarBooking.addCall",
    booked: "settings.calendarBooking.bookedCall",
    cancelled: "settings.calendarBooking.cancelledCall",
  },
} as const satisfies Record<BookingKind, Record<string, string>>;

export function bookingErrorKey(error: string) {
  switch (error) {
    case "slot":
      return "settings.calendarBooking.slot";
    case "duplicate":
      return "settings.calendarBooking.duplicateError";
    case "unavailable":
      return "settings.calendarBooking.unavailable";
    case "expired":
      return "settings.calendarBooking.expired";
    case "limit":
      return "settings.calendarBooking.limit";
    case "rate":
      return "settings.calendarBooking.rate";
    default:
      return "settings.calendarBooking.invalid";
  }
}

export const fieldClass =
  "w-full rounded border border-control-border bg-surface px-3 py-2 text-sm text-text";
export const panelClass = "rounded-lg border border-border bg-surface p-5";
