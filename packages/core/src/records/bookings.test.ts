import { beforeEach, describe, expect, it } from "vitest";
import { buildAccessSnapshot, type ProfilePermissions, standardPermissions } from "../access";
import { DEFAULT_BOOKING_CALENDAR, DEFAULT_BOOKING_PREFERENCES } from "./booking";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "./fixture";
import { retireService } from "./retire-service";

// A Wednesday, 10:00 in Istanbul; the default hours are 09:00-17:00 on weekdays.
const NOW = new Date("2027-01-13T07:00:00.000Z");
const MEMBERS = ["ada", "can", "eve"];
let org = 0;
const make = (userId = "ada", options: FixtureRecordServiceOptions = {}) =>
  createFixtureRecordService(
    { orgId: `bookings-${org}`, orgSlug: "o", orgName: "O", userId, role: "admin" },
    { system: true, now: () => NOW, listMemberIds: async () => MEMBERS, ...options },
  );
const addService = (extra = {}) =>
  make().create("Services__s", {
    Service_Name: "Consulting",
    Duration: 60,
    Members: ["ada", "can"],
    Price: 500,
    ...extra,
  });
const addContact = async () => {
  const { id } = await make().create("Contacts", { Last_Name: "Client" });
  return { module: "Contacts", id };
};
const book = async (service: string, start: string, extra = {}, by = make()) =>
  by.create("Appointments__s", {
    Appointment_Name: "Visit",
    Appointment_For: await addContact(),
    Service_Name: { module: "Services__s", id: service },
    Appointment_Start_Time: start,
    ...extra,
  });
const failure = (key: string, field?: string) => ({
  code: "validation",
  ...(field
    ? { fieldErrorTexts: { [field]: [expect.objectContaining({ key })] } }
    : { messageKey: key }),
});
const move = (start: string) => ({
  Appointment_Start_Time: start,
  Reschedule_Reason: "By Customer",
  Reschedule_Note: "Asked by phone",
});
const cancel = { Status: "Cancelled", Cancellation_Reason: "By Team", Cancellation_Note: "Ill" };

beforeEach(() => {
  org += 1;
});

describe("services", () => {
  it("starts with the usual availability and keeps only what its kind of days needs", async () => {
    const { id, fields } = await addService({ Available_Dates: "2027-01-21" });
    expect(fields).toMatchObject({
      Availability_Type: "Every Business Day",
      Available_Timings: "Same as Business Hours",
      Available_Dates: null,
      Location: "Business Address",
      Status: "Active",
    });
    const dated = await make().update("Services__s", id, {
      Availability_Type: "Specific Date(s)",
      Available_Dates: "2027-01-22; 2027-01-21,2027-01-22",
      Available_Timings: "Custom Time",
      Custom_Timings: "13:00 - 15:00, 09:00-10:00",
    });
    expect(dated.fields).toMatchObject({
      Available_Dates: "2027-01-21, 2027-01-22",
      Custom_Timings: "09:00-10:00, 13:00-15:00",
    });
  });

  it.each([
    [{ Duration: 0 }, "Duration", "serviceDuration"],
    [{ Duration: 1441 }, "Duration", "serviceDuration"],
    [{ Price: -1 }, "Price", "servicePrice"],
    [{ Members: [] }, "Members", "requiredField"],
    [{ Members: ["stranger"] }, "Members", "chooseMember"],
    [
      { Availability_Type: "Specific Date Range", Available_From: "2027-01-21" },
      "Available_Till",
      "requiredField",
    ],
    [
      {
        Availability_Type: "Specific Date Range",
        Available_From: "2027-01-21",
        Available_Till: "2027-01-20",
      },
      "Available_Till",
      "serviceRange",
    ],
    [
      { Availability_Type: "Specific Date(s)", Available_Dates: "21.01.2027" },
      "Available_Dates",
      "serviceDates",
    ],
    [
      { Availability_Type: "Specific Date(s)", Available_Dates: "2027-01-23" },
      "Available_Dates",
      "serviceClosedDay",
    ],
    [
      { Availability_Type: "Specific Day(s)", Available_Weekdays: [] },
      "Available_Weekdays",
      "requiredField",
    ],
    [
      { Availability_Type: "Specific Day(s)", Available_Weekdays: ["Sunday"] },
      "Available_Weekdays",
      "serviceClosedWeekday",
    ],
    [
      { Available_Timings: "Custom Time", Custom_Timings: "9-10" },
      "Custom_Timings",
      "serviceTimings",
    ],
    [
      { Available_Timings: "Custom Time", Custom_Timings: "09:00-11:00, 10:00-12:00" },
      "Custom_Timings",
      "serviceTimingsOverlap",
    ],
    [
      {
        Available_Timings: "Custom Time",
        Custom_Timings: "09:00-10:00, 10:00-11:00, 11:00-12:00, 13:00-14:00",
      },
      "Custom_Timings",
      "serviceTimingsLimit",
    ],
    [
      { Available_Timings: "Custom Time", Custom_Timings: "08:00-10:00" },
      "Custom_Timings",
      "serviceTimingsHours",
    ],
  ])("refuses %j", async (extra, field, key) => {
    await expect(addService(extra)).rejects.toMatchObject(failure(key, field));
  });

  it("has a name of its own, also when it comes back from the recycle bin", async () => {
    const { id } = await addService();
    await expect(addService({ Service_Name: " consulting" })).rejects.toMatchObject(
      failure("duplicateServiceName", "Service_Name"),
    );
    await make().delete("Services__s", [id]);
    await addService();
    const [entry] = (await make().recycleBin.list({ page: 1, perPage: 10 })).entries;
    await expect(make().recycleBin.restore([entry?.id as string])).rejects.toMatchObject(
      failure("duplicateServiceName", "Service_Name"),
    );
  });

  it("closes for a while, retires from a day on and comes back", async () => {
    const { id } = await addService();
    const service = make();
    await expect(
      service.update("Services__s", id, { Unavailable_Till: "2027-01-13T06:00:00Z" }),
    ).rejects.toMatchObject(failure("serviceClosedUntil", "Unavailable_Till"));
    const closed = await service.update("Services__s", id, {
      Unavailable_Till: "2027-01-13T21:00:00Z",
    });
    expect(closed.fields).toMatchObject({
      Status: "Temporarily Unavailable",
      Unavailable_From: NOW.toISOString(),
    });
    await expect(book(id, "2027-01-13T08:00:00Z")).rejects.toMatchObject(
      failure("bookingServiceClosed"),
    );
    await book(id, "2027-01-21T08:00:00Z");
    expect(
      (await service.update("Services__s", id, { Unavailable_Till: null })).fields,
    ).toMatchObject({ Status: "Active", Unavailable_From: null });
    await service.update("Services__s", id, { Not_In_Use_From: "2027-01-22T00:00:00Z" });
    await expect(book(id, "2027-01-22T08:00:00Z")).rejects.toMatchObject(
      failure("bookingServiceNotInUse"),
    );
    const list = await service.list("Services__s", {
      viewId: "active-services",
      page: 1,
      perPage: 10,
    });
    expect(list.records.map((row) => row.id)).toContain(id);
  });

  it("goes out of use together with the appointments that were to follow", async () => {
    const { id } = await addService();
    const before = await book(id, "2027-01-20T08:00:00Z");
    const after = await book(id, "2027-01-21T08:00:00Z");
    const from = "2027-01-20T21:00:00Z";
    const service = make();
    expect(await service.pendingAppointments(id, from)).toEqual([after.id]);
    await expect(retireService(service, id, { from, pending: "cancel" })).rejects.toMatchObject({
      fieldErrors: {
        Cancellation_Reason: [expect.any(String)],
        Cancellation_Note: [expect.any(String)],
      },
    });
    const result = await retireService(service, id, {
      from,
      pending: "cancel",
      reason: "By Team",
      note: "No longer offered",
    });
    expect(result).toMatchObject({ cancelled: 1, record: { fields: { Status: "Active" } } });
    expect((await service.get("Appointments__s", after.id)).fields).toMatchObject({
      Status: "Cancelled",
      Cancellation_Note: "No longer offered",
    });
    expect((await service.get("Appointments__s", before.id)).fields.Status).toBe("Scheduled");
    expect(
      (await service.update("Services__s", id, { Not_In_Use_From: null })).fields.Not_In_Use_From,
    ).toBeNull();
  });

  it("stays while appointments are still to come", async () => {
    const { id } = await addService();
    const visit = await book(id, "2027-01-21T08:00:00Z");
    await expect(make().delete("Services__s", [id])).rejects.toMatchObject({
      messageKey: "serviceBooked",
    });
    await make().update("Appointments__s", visit.id, cancel);
    await make().delete("Services__s", [id]);
  });
});

describe("appointments", () => {
  it("takes duration, end, place and member from the service", async () => {
    const { id } = await addService({ Members: ["can"] });
    const visit = await book(
      id,
      "2027-01-21T06:00:30Z",
      {},
      make("ada", {
        bookingCalendar: async () => ({
          ...DEFAULT_BOOKING_CALENDAR,
          businessAddress: "Main St 1",
        }),
      }),
    );
    expect(visit.fields).toMatchObject({
      Appointment_Start_Time: "2027-01-21T06:00:00.000Z",
      Appointment_End_Time: "2027-01-21T07:00:00.000Z",
      Duration: 60,
      Location: "Business Address",
      Address: "Main St 1",
      Owner: "can",
      Status: "Scheduled",
      Rescheduled_Count: 0,
    });
    await expect(make().update("Appointments__s", visit.id, { Duration: 5 })).rejects.toMatchObject(
      { code: "validation" },
    );
  });

  it("gives one of two simultaneous bookings the member and refuses the other", async () => {
    const { id } = await addService();
    const both = await Promise.allSettled([
      book(id, "2027-01-21T08:00:00Z", { Owner: "ada" }),
      book(id, "2027-01-21T08:30:00Z", { Owner: "ada" }, make("can")),
    ]);
    expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(both.find(({ status }) => status === "rejected")).toMatchObject({
      reason: failure("bookingMemberBusy"),
    });
    // Without a member the free one takes it; a third finds nobody.
    expect((await book(id, "2027-01-21T08:00:00Z")).fields.Owner).toBe("can");
    await expect(book(id, "2027-01-21T08:00:00Z")).rejects.toMatchObject(
      failure("bookingMemberBusy"),
    );
  });

  it("refuses members who are away, not in the service or gone", async () => {
    const { id } = await addService();
    const away = make("ada", {
      bookingCalendar: async () => ({
        ...DEFAULT_BOOKING_CALENDAR,
        unavailable: [
          { userId: "ada", startsAt: "2027-01-21T00:00:00Z", endsAt: "2027-01-22T00:00:00Z" },
        ],
      }),
    });
    await expect(book(id, "2027-01-21T08:00:00Z", { Owner: "ada" }, away)).rejects.toMatchObject(
      failure("bookingMemberUnavailable"),
    );
    expect((await book(id, "2027-01-21T08:00:00Z", {}, away)).fields.Owner).toBe("can");
    await expect(book(id, "2027-01-21T10:00:00Z", { Owner: "eve" })).rejects.toMatchObject(
      failure("bookingMemberNotInService", "Owner"),
    );
    const left = make("ada", { listMemberIds: async () => ["ada"] });
    await book(id, "2027-01-21T11:00:00Z", { Owner: "ada" });
    await expect(book(id, "2027-01-21T11:00:00Z", {}, left)).rejects.toMatchObject(
      failure("bookingMemberBusy"),
    );
  });

  it("moves only with a reason and a note, at most ten times, and remembers every move", async () => {
    const { id } = await addService({ Members: ["ada"] });
    const visit = await book(id, "2027-01-21T08:00:00Z");
    const service = make();
    await expect(
      service.update("Appointments__s", visit.id, {
        Appointment_Start_Time: "2027-01-21T09:00:00Z",
      }),
    ).rejects.toMatchObject({ reason: "mandatory" });
    await expect(
      service.update("Appointments__s", visit.id, move("2027-01-23T08:00:00Z")),
    ).rejects.toMatchObject(failure("bookingOutsideHours"));
    for (let index = 0; index < 10; index++)
      await service.update(
        "Appointments__s",
        visit.id,
        move(index % 2 ? "2027-01-21T08:00:00Z" : "2027-01-21T08:30:00Z"),
      );
    const { fields } = await service.get("Appointments__s", visit.id);
    expect(fields).toMatchObject({
      Rescheduled_Count: 10,
      Appointment_End_Time: "2027-01-21T09:00:00.000Z",
      Reschedule_Reason: "By Customer",
    });
    expect(fields.Reschedule_History).toHaveLength(10);
    expect((fields.Reschedule_History as unknown[])[0]).toEqual({
      from: "2027-01-21T08:00:00.000Z",
      to: "2027-01-21T08:30:00.000Z",
      reason: "By Customer",
      note: "Asked by phone",
      by: "ada",
      at: NOW.toISOString(),
    });
    await expect(
      service.update("Appointments__s", visit.id, move("2027-01-21T10:00:00Z")),
    ).rejects.toMatchObject(failure("bookingRescheduleLimit"));
  });

  it("cancels with a reason, frees the time and stays cancelled", async () => {
    const { id } = await addService({ Members: ["ada"] });
    const visit = await book(id, "2027-01-21T08:00:00Z");
    const service = make();
    await expect(
      service.update("Appointments__s", visit.id, {
        Status: "Cancelled",
        Cancellation_Reason: "By Team",
      }),
    ).rejects.toMatchObject({
      reason: "mandatory",
      fieldErrors: { Cancellation_Note: [expect.any(String)] },
    });
    expect((await service.update("Appointments__s", visit.id, cancel)).fields).toMatchObject({
      Status: "Cancelled",
      Cancelled_Time: NOW.toISOString(),
    });
    await book(id, "2027-01-21T08:00:00Z");
    for (const change of [
      { Status: "Scheduled" },
      { Status: "Completed" },
      move("2027-01-21T12:00:00Z"),
    ])
      await expect(service.update("Appointments__s", visit.id, change)).rejects.toMatchObject(
        failure("bookingFinished"),
      );
    await service.update("Appointments__s", visit.id, { Additional_Information: "Call back" });
  });

  it("is overdue until somebody completes it, or completes itself", async () => {
    const { id } = await addService();
    const visit = await book(id, "2027-01-12T08:00:00Z");
    const service = make();
    expect((await service.get("Appointments__s", visit.id)).fields.Status).toBe("Overdue");
    const overdue = () =>
      service
        .list("Appointments__s", { viewId: "overdue-appointments", page: 1, perPage: 100 })
        .then(({ records }) => records.some((row) => row.id === visit.id));
    expect(await overdue()).toBe(true);
    await service.saveBookingPreferences({
      ...DEFAULT_BOOKING_PREFERENCES,
      requireCompletion: false,
    });
    expect((await service.get("Appointments__s", visit.id)).fields.Status).toBe("Completed");
    expect(await overdue()).toBe(false);
    await service.saveBookingPreferences(DEFAULT_BOOKING_PREFERENCES);
    expect(
      (await service.update("Appointments__s", visit.id, { Status: "Completed" })).fields,
    ).toMatchObject({ Status: "Completed", Completed_Time: NOW.toISOString() });
  });

  it("asks for the job sheet of services that need one", async () => {
    const { id } = await addService({ Job_Sheet_Required: true });
    const visit = await book(id, "2027-01-12T08:00:00Z");
    const service = make();
    await service.saveBookingPreferences({ ...DEFAULT_BOOKING_PREFERENCES, useJobSheet: true });
    await expect(
      service.update("Appointments__s", visit.id, { Status: "Completed" }),
    ).rejects.toMatchObject(failure("bookingJobSheet", "Job_Sheet"));
    await service.update("Appointments__s", visit.id, { Status: "Completed", Job_Sheet: "Done" });
  });

  it("checks a new member like a new booking, for every record of a batch", async () => {
    const { id } = await addService();
    const [first, second] = [
      await book(id, "2027-01-21T08:00:00Z", { Owner: "ada" }),
      await book(id, "2027-01-21T08:00:00Z", { Owner: "can" }),
    ];
    const service = make();
    await expect(service.changeOwner("Appointments__s", [second.id], "ada")).rejects.toMatchObject(
      failure("bookingMemberBusy"),
    );
    await service.update("Services__s", id, { Members: ["ada", "can", "eve"] });
    await expect(
      service.changeOwner("Appointments__s", [first.id, second.id], "eve"),
    ).rejects.toMatchObject(failure("bookingMemberBusy"));
    expect((await service.get("Appointments__s", first.id)).fields.Owner).toBe("ada");
  });

  it("does not come back from the recycle bin over another booking", async () => {
    const { id } = await addService({ Members: ["ada"] });
    const visit = await book(id, "2027-01-21T08:00:00Z");
    await make().delete("Appointments__s", [visit.id]);
    const other = await book(id, "2027-01-21T08:00:00Z");
    const bin = make().recycleBin;
    const [entry] = (await bin.list({ page: 1, perPage: 10 })).entries;
    await expect(bin.restore([entry?.id as string])).rejects.toMatchObject(
      failure("bookingMemberBusy"),
    );
    await make().update("Appointments__s", other.id, cancel);
    await bin.restore([entry?.id as string]);
    expect((await make().get("Appointments__s", visit.id)).fields.Status).toBe("Scheduled");
  });

  it("goes with its record and follows a converted lead", async () => {
    const { id } = await addService();
    const service = make();
    const lead = await service.create("Leads", { Last_Name: "Prospect", Company: "Acme" });
    const visit = await book(id, "2027-01-21T08:00:00Z", {
      Appointment_For: { module: "Leads", id: lead.id },
    });
    const result = await service.convertLead(lead.id, { contact: { create: {} } });
    const contactId = String(result.contactId);
    const moved = (await service.get("Appointments__s", visit.id)).fields.Appointment_For;
    expect(moved).toMatchObject({ module: "Contacts", id: contactId });
    await service.delete("Contacts", [contactId]);
    await expect(service.get("Appointments__s", visit.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("offers free times without telling what fills the others", async () => {
    const { id } = await addService();
    const visit = await book(id, "2027-01-21T06:00:00Z", { Owner: "ada" });
    const day = { from: "2027-01-20T21:00:00Z", to: "2027-01-21T21:00:00Z" };
    const times = await make().bookingTimes(id, day);
    expect(times[0]).toEqual({ start: "2027-01-21T06:00:00.000Z", memberIds: ["can"] });
    expect((await make().bookingTimes(id, { ...day, exceptId: visit.id }))[0]?.memberIds).toEqual([
      "ada",
      "can",
    ]);
    await expect(
      make().bookingTimes(id, { ...day, to: "2027-03-14T21:00:00Z" }),
    ).rejects.toMatchObject({ code: "validation" });
  });
});

describe("permissions", () => {
  const snapshot = (change: (permissions: ProfilePermissions) => void = () => {}) => {
    const permissions = standardPermissions();
    change(permissions);
    return buildAccessSnapshot({
      orgId: `bookings-${org}`,
      userId: "can",
      version: 1,
      profile: { id: "p", kind: "standard", permissions },
      fieldRows: [],
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: MEMBERS.map((userId) => ({ userId, roleId: "r", profileId: "p" })),
      groupMembers: [],
      defaults: [{ module: "Services__s", level: "public_read" }],
      rules: [],
    });
  };
  const member = (change?: Parameters<typeof snapshot>[0]) =>
    make("can", { system: false, access: async () => snapshot(change) });

  it("keeps completing, moving and cancelling apart from editing", async () => {
    const { id } = await addService({ Members: ["can"] });
    const visit = await book(id, "2027-01-21T08:00:00Z");
    const limited = member((permissions) => {
      permissions.features.appointments = { complete: false, reschedule: false, cancel: false };
    });
    for (const change of [cancel, { Status: "Completed" }, move("2027-01-21T09:00:00Z")])
      await expect(limited.update("Appointments__s", visit.id, change)).rejects.toMatchObject({
        code: "permission_denied",
      });
    await limited.update("Appointments__s", visit.id, { Additional_Information: "x" });
    await member().update("Appointments__s", visit.id, move("2027-01-21T09:00:00Z"));
  });

  it("lets the member read whom an appointment is for, while the preference says so", async () => {
    const { id } = await addService({ Members: ["can"] });
    const visit = await book(id, "2027-01-21T08:00:00Z");
    const contact = visit.fields.Appointment_For as { id: string };
    const hidden = await addContact();
    await expect(member().get("Contacts", hidden.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await member().get("Contacts", contact.id)).$access).toBe("read");
    await expect(member().update("Contacts", contact.id, { Last_Name: "X" })).rejects.toMatchObject(
      { code: "permission_denied" },
    );
    await expect(
      member().saveBookingPreferences(DEFAULT_BOOKING_PREFERENCES),
    ).rejects.toMatchObject({ code: "permission_denied" });
    await make().saveBookingPreferences({
      ...DEFAULT_BOOKING_PREFERENCES,
      shareRelatedRecord: false,
    });
    await expect(member().get("Contacts", contact.id)).rejects.toMatchObject({ code: "not_found" });
    await make().saveBookingPreferences(DEFAULT_BOOKING_PREFERENCES);
    await make().update("Appointments__s", visit.id, cancel);
    await expect(member().get("Contacts", contact.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("belongs to one organization", async () => {
    const { id } = await addService();
    await make().saveBookingPreferences({ ...DEFAULT_BOOKING_PREFERENCES, useJobSheet: true });
    org += 1;
    await expect(make().get("Services__s", id)).rejects.toMatchObject({ code: "not_found" });
    expect((await make().bookingSettings()).preferences).toEqual(DEFAULT_BOOKING_PREFERENCES);
  });
});
