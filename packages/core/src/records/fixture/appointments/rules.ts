import { type ErrorText, errorText, ValidationError } from "../../../errors";
import {
  APPOINTMENTS,
  appointmentInterval,
  appointmentStatus,
  type BookingRefusal,
  DEFAULT_BOOKING_PREFERENCES,
  type Interval,
  MAX_RESCHEDULES,
  memberIdsOf,
  memberRefusal,
  SERVICES,
  serviceRefusal,
} from "../../booking";
import type { FieldValue, JsonObject, RecordData } from "../../contract";
import { sameValue } from "../../same-value";
import { referenceId } from "../campaigns/hooks";
import { bookingRules, type FixtureHookContext, type FixtureModuleHooks } from "../hooks";

const REFUSALS: Readonly<Record<BookingRefusal, ErrorText>> = {
  serviceNotInUse: errorText("bookingServiceNotInUse", "This service is not in use at that time."),
  serviceClosed: errorText(
    "bookingServiceClosed",
    "This service is temporarily unavailable at that time.",
  ),
  serviceUnavailable: errorText(
    "bookingServiceUnavailable",
    "This service is not offered at that time.",
  ),
  outsideBusinessHours: errorText(
    "bookingOutsideHours",
    "That time is outside the business hours of the organization.",
  ),
  memberNotInService: errorText(
    "bookingMemberNotInService",
    "This member does not provide the service.",
  ),
  memberUnavailable: errorText(
    "bookingMemberUnavailable",
    "The member is marked as unavailable at that time.",
  ),
  memberBusy: errorText(
    "bookingMemberBusy",
    "The member already has an appointment at that time. Choose another time or member.",
  ),
};
const START = "Appointment_Start_Time";
const refused = (reason: BookingRefusal) =>
  new ValidationError(
    { [reason === "memberNotInService" ? "Owner" : START]: [REFUSALS[reason]] },
    REFUSALS[reason],
  );
const refuse = (field: string, key: string, text: string, values?: Record<string, number>) =>
  new ValidationError({ [field]: [errorText(key, text, values)] }, errorText(key, text, values));

/** Times a member is taken by appointments; a cancelled one is free again. */
export function memberAppointments(
  records: ReadonlyMap<string, RecordData>,
  memberId: string,
  exceptId?: string,
): Interval[] {
  const taken: Interval[] = [];
  for (const { id, fields } of records.values()) {
    if (id === exceptId || fields.Owner !== memberId || fields.Status === "Cancelled") continue;
    const interval = appointmentInterval(fields);
    if (interval) taken.push(interval);
  }
  return taken;
}

const text = (value: FieldValue | undefined) => (typeof value === "string" ? value.trim() : "");
/** A change of plan names its reason and says why, as one request. */
function requireExplanation(
  fields: Record<string, FieldValue>,
  input: Readonly<Record<string, FieldValue>>,
  prefix: "Reschedule" | "Cancellation",
) {
  const missing = [`${prefix}_Reason`, `${prefix}_Note`].filter((name) => !text(input[name]));
  if (missing.length)
    throw new ValidationError(
      Object.fromEntries(
        missing.map((name) => [name, [errorText("requiredField", "This field is required.")]]),
      ),
      undefined,
      "mandatory",
    );
  fields[`${prefix}_Note`] = text(input[`${prefix}_Note`]);
}

export const appointmentsHooks: FixtureModuleHooks = {
  applyRules(fields, input, previous, ctx) {
    const { calendar, preferences, now, imported, records } = bookingRules(ctx);
    const serviceId = referenceId(fields.Service_Name) ?? "";
    const service = records(SERVICES).get(serviceId)?.fields;
    if (!service && !previous) throw refuse("Service_Name", "bookingService", "Choose a service.");
    const subject = fields.Appointment_For;
    const forAccount =
      subject !== null && typeof subject === "object" && "module" in subject
        ? subject.module === "Accounts"
        : false;
    if (!forAccount) fields.Contact_Name = null;

    if (previous) {
      const state = appointmentStatus(previous, now, preferences);
      const wanted = "Status" in input ? input.Status : undefined;
      const moved = START in input && !sameValue(fields[START] ?? null, previous[START] ?? null);
      const reassigned = "Owner" in input && fields.Owner !== previous.Owner;
      const wantsState = wanted !== undefined && wanted !== null && wanted !== state;
      if (
        "Service_Name" in input &&
        referenceId(previous.Service_Name) !== referenceId(fields.Service_Name)
      )
        throw refuse(
          "Service_Name",
          "bookingServiceFixed",
          "The service of an appointment cannot be changed. Book a new appointment.",
        );
      if ((moved || reassigned || wantsState) && (state === "Completed" || state === "Cancelled"))
        throw refuse(
          moved ? START : wantsState ? "Status" : "Owner",
          "bookingFinished",
          "A completed or cancelled appointment cannot be changed.",
        );
      // What the reader saw (Overdue) is not a state to store.
      fields.Status = previous.Status ?? "Scheduled";
      if (moved) {
        const count = Number(previous.Rescheduled_Count ?? 0);
        if (count >= MAX_RESCHEDULES)
          throw refuse(
            START,
            "bookingRescheduleLimit",
            `An appointment can be rescheduled at most ${MAX_RESCHEDULES} times.`,
            { max: MAX_RESCHEDULES },
          );
        requireExplanation(fields, input, "Reschedule");
        settleTimes(fields, Number(previous.Duration));
        fields.Rescheduled_Count = count + 1;
        fields.Reschedule_History = [
          ...(Array.isArray(previous.Reschedule_History) ? previous.Reschedule_History : []),
          {
            from: previous[START] ?? null,
            to: fields[START] ?? null,
            reason: text(fields.Reschedule_Reason),
            note: text(fields.Reschedule_Note),
            by: text(fields.Modified_By),
            at: now.toISOString(),
          } satisfies JsonObject,
        ];
      } else {
        fields.Reschedule_Reason = previous.Reschedule_Reason ?? null;
        fields.Reschedule_Note = previous.Reschedule_Note ?? null;
      }
      if (wantsState && wanted === "Cancelled") {
        requireExplanation(fields, input, "Cancellation");
        fields.Status = "Cancelled";
        fields.Cancelled_Time = now.toISOString();
      } else {
        fields.Cancellation_Reason = previous.Cancellation_Reason ?? null;
        fields.Cancellation_Note = previous.Cancellation_Note ?? null;
        if (wantsState && wanted === "Completed") {
          if (
            preferences.useJobSheet &&
            service?.Job_Sheet_Required === true &&
            !text(fields.Job_Sheet)
          )
            throw refuse(
              "Job_Sheet",
              "bookingJobSheet",
              "Fill in the job sheet before you complete this appointment.",
            );
          fields.Status = "Completed";
          fields.Completed_Time = now.toISOString();
        } else if (wantsState)
          throw refuse(
            "Status",
            "bookingState",
            "An appointment can only be completed or cancelled.",
          );
      }
      if ((moved || reassigned) && fields.Status !== "Cancelled")
        assertBookable(fields, service, ctx, String(fields.id));
      return;
    }

    if (!service) return;
    settleTimes(fields, Number(service.Duration));
    const place = service.Location;
    if (place !== "Business and Client Address") fields.Location = place ?? null;
    else fields.Location ??= "Business Address";
    if (fields.Location === "Business Address" && !text(fields.Address))
      fields.Address = calendar.businessAddress || null;
    // Only a file can bring appointments that are already over.
    const over = imported && ["Completed", "Cancelled"].includes(String(fields.Status));
    if (!over) {
      fields.Status = "Scheduled";
      if (!("Owner" in input)) fields.Owner = freeMember(fields, service, ctx);
      assertBookable(fields, service, ctx, String(fields.id));
    }
  },
  readFields: ["Status"],
  readRecord: (record, now, settings) => ({
    ...record,
    fields: {
      ...record.fields,
      Status: appointmentStatus(
        record.fields,
        now,
        settings?.preferences ?? DEFAULT_BOOKING_PREFERENCES,
      ),
    },
  }),
  /**
   * Runs for every record of a batch after the ones before it are stored, inside the write that
   * no other write can enter: of two bookings for one member and time only one succeeds.
   */
  afterWrite(record, previous, ctx) {
    const { fields } = record;
    if (fields.Status === "Cancelled") return;
    if (
      previous &&
      previous.fields.Status !== "Cancelled" &&
      previous.fields.Owner === fields.Owner &&
      previous.fields[START] === fields[START]
    )
      return;
    if (fields.Status === "Completed" && !previous) return;
    assertMemberFree(record, bookingRules(ctx).records(APPOINTMENTS));
  },
};

export function assertMemberFree(record: RecordData, records: ReadonlyMap<string, RecordData>) {
  const booking = appointmentInterval(record.fields);
  if (
    booking &&
    memberAppointments(records, String(record.fields.Owner), record.id).some(
      (other) => other.start < booking.end && booking.start < other.end,
    )
  )
    throw refused("memberBusy");
}

function settleTimes(fields: Record<string, FieldValue>, minutes: number) {
  const start = Math.floor(Date.parse(String(fields[START])) / 60_000) * 60_000;
  fields[START] = new Date(start).toISOString();
  fields.Duration = minutes;
  fields.Appointment_End_Time = new Date(start + minutes * 60_000).toISOString();
}

function assertBookable(
  fields: Readonly<Record<string, FieldValue>>,
  service: Readonly<Record<string, FieldValue>> | undefined,
  ctx: FixtureHookContext,
  id: string,
) {
  const booking = appointmentInterval(fields);
  if (!service || !booking) throw refuse("Service_Name", "bookingService", "Choose a service.");
  const { calendar, preferences, isMember, records } = bookingRules(ctx);
  const member = String(fields.Owner);
  const reason =
    serviceRefusal(service, booking, calendar, preferences) ??
    (isMember(member) ? null : "memberNotInService") ??
    memberRefusal(
      service,
      member,
      booking,
      calendar,
      memberAppointments(records(APPOINTMENTS), member, id),
    );
  if (reason) throw refused(reason);
}

/** Whoever books, when they provide the service and are free; otherwise the first free member. */
function freeMember(
  fields: Readonly<Record<string, FieldValue>>,
  service: Readonly<Record<string, FieldValue>>,
  ctx: FixtureHookContext,
): FieldValue {
  const { calendar, isMember, records } = bookingRules(ctx);
  const members = memberIdsOf(service.Members).filter(isMember);
  const booking = appointmentInterval(fields);
  const own = String(fields.Owner);
  const candidates = members.includes(own)
    ? [own, ...members.filter((member) => member !== own)]
    : members;
  const taken = records(APPOINTMENTS);
  const free =
    booking &&
    candidates.find(
      (member) =>
        !memberRefusal(service, member, booking, calendar, memberAppointments(taken, member)),
    );
  return free || (candidates[0] ?? null);
}
