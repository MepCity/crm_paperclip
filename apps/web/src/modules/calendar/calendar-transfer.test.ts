import { createFixtureRecordService } from "@crm/core/records/fixture";
import { expect, test } from "vitest";
import { importEvents, ownMeetings } from "./calendar-transfer";
import { meetingsToIcs, parseIcs } from "./ics";

test("importing the same calendar twice adds its events once, and exports only own meetings", async () => {
  const ctx = {
    orgId: "calendar-transfer",
    orgSlug: "calendar-transfer",
    orgName: "Calendar Transfer",
    userId: "calendar-owner",
    role: "admin" as const,
  };
  const service = createFixtureRecordService(ctx, {
    listMemberIds: async () => [ctx.userId, "someone-else"],
  });
  const before = (await ownMeetings(service)).length;
  const file = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:x1",
    "SUMMARY:Imported review",
    "DTSTART;TZID=Europe/Istanbul:20270105T100000",
    "DTEND;TZID=Europe/Istanbul:20270105T110000",
    "LOCATION:Room 4",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const events = parseIcs(file, "UTC");
  expect(await importEvents(service, events, ctx.userId)).toEqual({
    created: 1,
    skipped: 0,
    failed: 0,
    firstOnly: 0,
  });
  expect(await importEvents(service, events, ctx.userId)).toEqual({
    created: 0,
    skipped: 1,
    failed: 0,
    firstOnly: 0,
  });
  const own = await ownMeetings(service);
  expect(own.length).toBe(before + 1);
  const imported = own.find((record) => record.fields.Event_Title === "Imported review");
  expect(imported?.fields).toMatchObject({
    Start_DateTime: "2027-01-05T07:00:00.000Z",
    End_DateTime: "2027-01-05T08:00:00.000Z",
    Venue: "Room 4",
  });
  await service.create("Events", {
    Owner: "someone-else",
    Event_Title: "Not mine",
    Start_DateTime: "2027-01-06T07:00:00.000Z",
    End_DateTime: "2027-01-06T08:00:00.000Z",
    Meeting_Venue__s: "Client location",
  });
  const exported = meetingsToIcs(await ownMeetings(service), new Date(), "crm.test");
  expect(exported).toContain("SUMMARY:Imported review");
  expect(exported).toContain("DTSTART:20270105T070000Z");
  expect(exported).not.toContain("Not mine");
}, 30_000);

test("a second import skips all-day events, and repeating events keep their repeat", async () => {
  const ctx = {
    orgId: "calendar-transfer-2",
    orgSlug: "calendar-transfer-2",
    orgName: "Calendar Transfer 2",
    userId: "calendar-owner",
    role: "admin" as const,
  };
  const service = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const file = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "SUMMARY:Fuar",
    "DTSTART;VALUE=DATE:20270106",
    "DTEND;VALUE=DATE:20270109",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "SUMMARY:Long repeat",
    "DTSTART:20270111T090000Z",
    "RRULE:FREQ=DAILY;INTERVAL=100;COUNT=1000",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "SUMMARY:Hourly",
    "DTSTART:20270112T090000Z",
    "RRULE:FREQ=HOURLY;COUNT=4",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const events = parseIcs(file, "Europe/Istanbul");
  expect(await importEvents(service, events, ctx.userId)).toEqual({
    created: 3,
    skipped: 0,
    failed: 0,
    firstOnly: 1,
  });
  expect(await importEvents(service, events, ctx.userId)).toMatchObject({ created: 0, skipped: 3 });
  // What the app writes itself is recognised as well.
  const exported = parseIcs(
    meetingsToIcs(await ownMeetings(service), new Date(), "crm.test"),
    "Europe/Istanbul",
  );
  expect(await importEvents(service, exported, ctx.userId)).toMatchObject({ created: 0 });
  const repeating = (
    await service.list("Events", { viewId: "all-meetings", page: 1, perPage: 100 })
  ).records.find((record) => record.fields.Event_Title === "Long repeat");
  expect(repeating?.fields.Recurring_Activity).toEqual({
    RRULE: "FREQ=DAILY;INTERVAL=100;COUNT=1000",
  });
}, 30_000);
