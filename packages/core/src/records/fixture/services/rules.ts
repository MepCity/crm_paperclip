import { ConflictError, errorText, type FieldErrorInput, ValidationError } from "../../../errors";
import { isRecordDay } from "../../../format";
import {
  APPOINTMENTS,
  appointmentStatus,
  formatTimings,
  isBusinessDay,
  MAX_AVAILABLE_DATES,
  MAX_CUSTOM_TIMINGS,
  MAX_DURATION_MINUTES,
  memberIdsOf,
  parseDates,
  parseTimings,
  SERVICES,
  serviceStatus,
  WEEKDAY_NAMES,
} from "../../booking";
import { referenceId } from "../campaigns/hooks";
import { bookingRules, type FixtureModuleHooks } from "../hooks";

const required = () => [errorText("requiredField", "This field is required.")];

/** When the service is offered, checked against the organization's opening hours. */
export const servicesHooks: FixtureModuleHooks = {
  applyRules(fields, input, previous, ctx) {
    const errors: FieldErrorInput = {};
    const { calendar, now } = bookingRules(ctx);
    const sent = (...names: string[]) => names.some((name) => Object.hasOwn(input, name));
    const { Duration: duration, Price: price } = fields;
    if (!(typeof duration === "number" && duration >= 1 && duration <= MAX_DURATION_MINUTES))
      errors.Duration = [
        errorText("serviceDuration", "Enter between 1 and 1440 minutes.", {
          max: MAX_DURATION_MINUTES,
        }),
      ];
    if (typeof price === "number" && price < 0)
      errors.Price = [errorText("servicePrice", "The price cannot be below zero.")];
    fields.Members = [...new Set(memberIdsOf(fields.Members))];
    if (!memberIdsOf(fields.Members).length) errors.Members = required();
    fields.Job_Sheet_Required = fields.Job_Sheet_Required === true;

    const type = fields.Availability_Type;
    const closedDay = (name: string) =>
      errorText("serviceClosedDay", `${name} is not a business day.`, { day: name });
    if (type !== "Specific Date Range") {
      fields.Available_From = null;
      fields.Available_Till = null;
    } else {
      const { Available_From: from, Available_Till: till } = fields;
      if (!from) errors.Available_From = required();
      if (!till) errors.Available_Till = required();
      if (from && till && String(till) < String(from))
        errors.Available_Till = [
          errorText("serviceRange", "The last day cannot be before the first day."),
        ];
    }
    if (type !== "Specific Date(s)") fields.Available_Dates = null;
    else {
      const dates = parseDates(fields.Available_Dates);
      const closed = dates.find((date) => isRecordDay(date) && !isBusinessDay(date, calendar));
      if (!dates.length) errors.Available_Dates = required();
      else if (dates.length > MAX_AVAILABLE_DATES || !dates.every(isRecordDay))
        errors.Available_Dates = [
          errorText("serviceDates", "Enter at most 100 days as YYYY-MM-DD, separated by commas.", {
            max: MAX_AVAILABLE_DATES,
          }),
        ];
      else if (closed && sent("Available_Dates", "Availability_Type"))
        errors.Available_Dates = [closedDay(closed)];
      fields.Available_Dates = dates.join(", ");
    }
    if (type !== "Specific Day(s)") fields.Available_Weekdays = null;
    else {
      const days = Array.isArray(fields.Available_Weekdays) ? fields.Available_Weekdays : [];
      const closed = days.find(
        (day) => !calendar.hours.workDays.includes(WEEKDAY_NAMES.indexOf(day as "Monday")),
      );
      if (!days.length) errors.Available_Weekdays = required();
      else if (closed && sent("Available_Weekdays", "Availability_Type"))
        errors.Available_Weekdays = [
          errorText("serviceClosedWeekday", "Choose only business days of the organization."),
        ];
    }

    if (fields.Available_Timings !== "Custom Time") fields.Custom_Timings = null;
    else {
      const timings = parseTimings(fields.Custom_Timings);
      const { workStart, workEnd } = calendar.hours;
      if (timings && !timings.length) errors.Custom_Timings = required();
      else if (!timings || timings.some(([start, end]) => end <= start))
        errors.Custom_Timings = [
          errorText("serviceTimings", "Enter times such as 09:00-12:00, 13:00-17:00."),
        ];
      else if (timings.length > MAX_CUSTOM_TIMINGS)
        errors.Custom_Timings = [
          errorText("serviceTimingsLimit", "Enter at most 3 time ranges.", {
            max: MAX_CUSTOM_TIMINGS,
          }),
        ];
      else if (
        timings.some(([start], index) => index > 0 && start < (timings[index - 1]?.[1] ?? ""))
      )
        errors.Custom_Timings = [
          errorText("serviceTimingsOverlap", "The time ranges cannot overlap."),
        ];
      else if (
        sent("Custom_Timings", "Available_Timings") &&
        timings.some(([start, end]) => start < workStart || end > workEnd)
      )
        errors.Custom_Timings = [
          errorText(
            "serviceTimingsHours",
            `Stay within the business hours ${workStart}-${workEnd}.`,
            { hours: `${workStart}-${workEnd}` },
          ),
        ];
      if (timings) fields.Custom_Timings = formatTimings(timings);
    }

    if (sent("Unavailable_From", "Unavailable_Till")) {
      const till = fields.Unavailable_Till;
      if (!till) {
        fields.Unavailable_From = null;
        fields.Unavailable_Till = null;
      } else {
        if (!input.Unavailable_From && !previous?.Unavailable_From)
          fields.Unavailable_From = now.toISOString();
        if (
          Date.parse(String(till)) <=
          Math.max(now.getTime(), Date.parse(String(fields.Unavailable_From)))
        )
          errors.Unavailable_Till = [
            errorText("serviceClosedUntil", "Choose a time in the future."),
          ];
      }
    }
    // The state is always read from the clock (`readRecord`), never stored.
    fields.Status = null;
    if (Object.keys(errors).length) throw new ValidationError(errors);
  },
  readFields: ["Status"],
  readRecord: (record, now, settings) => ({
    ...record,
    fields: {
      ...record.fields,
      Status: serviceStatus(record.fields, now, settings?.timeZone ?? "UTC"),
    },
  }),
  /** A booked service stays, so that nobody arrives for something that is gone. */
  afterDelete(ids, ctx) {
    const { preferences, now, records } = bookingRules(ctx);
    for (const { fields } of records(APPOINTMENTS).values())
      if (
        ids.includes(referenceId(fields.Service_Name) ?? "") &&
        appointmentStatus(fields, now, preferences) === "Scheduled"
      )
        throw new ConflictError(
          errorText(
            "serviceBooked",
            "This service has upcoming appointments. Cancel them or mark the service as not in use.",
          ),
        );
  },
  afterSeed(ctx) {
    for (const record of ctx.moduleStore(SERVICES).records.values())
      Object.assign(record.fields, { Members: [record.fields.Owner ?? null] });
  },
};
