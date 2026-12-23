import { createFixtureRecordService } from "@crm/core/records/fixture";
import { expect, test } from "vitest";
import { exportOwnMeetings, importEvents, ownMeetings } from "./calendar-transfer";
import { parseIcs } from "./ics";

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
  });
  expect(await importEvents(service, events, ctx.userId)).toEqual({
    created: 0,
    skipped: 1,
    failed: 0,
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
  const exported = await exportOwnMeetings(service, "crm.test");
  expect(exported).toContain("SUMMARY:Imported review");
  expect(exported).toContain("DTSTART:20270105T070000Z");
  expect(exported).not.toContain("Not mine");
}, 30_000);
