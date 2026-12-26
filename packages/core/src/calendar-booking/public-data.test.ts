import { expect, it } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { busyActivities } from "./public-data";

it("reads meetings crossing the start of the query and calls on the first day", async () => {
  const host = "booking-host";
  const records = createFixtureRecordService(
    {
      orgId: "booking-busy-activities",
      orgSlug: "booking-tests",
      orgName: "Booking Tests",
      userId: "booking-owner",
      role: "admin",
      timeZone: "UTC",
    },
    { system: true, listMemberIds: async () => [host] },
  );
  const meetingStart = "2027-01-12T23:30:00.000Z";
  const meetingEnd = "2027-01-13T00:30:00.000Z";
  const callStart = "2027-01-13T09:00:00.000Z";
  await records.create("Events", {
    Owner: host,
    Event_Title: "Consultation",
    Meeting_Venue__s: "Online",
    Start_DateTime: meetingStart,
    End_DateTime: meetingEnd,
  });
  const call = { Owner: host, Call_Type: "Outbound", Call_Duration: "30:00" };
  await records.create("Calls", {
    ...call,
    Call_Start_Time: callStart,
    Outgoing_Call_Status: "Scheduled",
  });
  await records.create("Calls", {
    ...call,
    Call_Start_Time: "2027-01-13T10:00:00.000Z",
    Outgoing_Call_Status: "Cancelled",
  });
  await records.create("Calls", {
    ...call,
    Call_Start_Time: "2027-01-12T10:00:00.000Z",
    Outgoing_Call_Status: "Scheduled",
  });

  const { occupied } = await busyActivities(records, host, "2027-01-13", "2027-01-14", []);
  expect(occupied).toEqual([
    { start: Date.parse(meetingStart), end: Date.parse(meetingEnd) },
    { start: Date.parse(callStart), end: Date.parse("2027-01-13T09:30:00.000Z") },
  ]);
});
