import { describe, expect, it } from "vitest";
import { ICS_MAX_EVENTS, IcsError, meetingsToIcs, parseIcs } from "./ics";

const now = new Date("2026-12-23T08:00:00Z");
const wrap = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");

describe("iCalendar files", () => {
  it("writes timed meetings in UTC and all-day meetings as dates, escaping text", () => {
    const file = meetingsToIcs(
      [
        {
          id: "m1",
          fields: {
            Event_Title: "Review; budget, Q1",
            Start_DateTime: "2026-12-24T11:00:00.000Z",
            End_DateTime: "2026-12-24T12:30:00.000Z",
            All_day: false,
            Venue: "Ofis\\2",
            Description: "line one\nline two",
          },
        },
        {
          id: "m2",
          fields: {
            Event_Title: "Holiday",
            Start_DateTime: "2026-12-25T00:00:00.000Z",
            End_DateTime: "2026-12-26T00:00:00.000Z",
            All_day: true,
          },
        },
      ],
      now,
      "crm.test",
    );
    expect(file).toContain("UID:m1@crm.test");
    expect(file).toContain("DTSTART:20261224T110000Z\r\nDTEND:20261224T123000Z");
    expect(file).toContain(String.raw`SUMMARY:Review\; budget\, Q1`);
    expect(file).toContain("LOCATION:Ofis\\\\2");
    expect(file).toContain("DESCRIPTION:line one\\nline two");
    expect(file).toContain("DTSTART;VALUE=DATE:20261225\r\nDTEND;VALUE=DATE:20261227");
    expect(file.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("reads back what it writes, with the same moments", () => {
    const meeting = {
      id: "m1",
      fields: {
        Event_Title: `Long title ${"x".repeat(120)}, with comma`,
        Start_DateTime: "2026-12-24T22:30:00.000Z",
        End_DateTime: "2026-12-24T23:30:00.000Z",
        All_day: false,
      },
    };
    const [read] = parseIcs(meetingsToIcs([meeting], now, "crm.test"), "Europe/Istanbul");
    expect(read).toMatchObject({
      title: meeting.fields.Event_Title,
      allDay: false,
      start: "2026-12-24T22:30:00.000Z",
      end: "2026-12-24T23:30:00.000Z",
    });
  });

  it("reads UTC, zoned and floating times and date-only events", () => {
    const events = parseIcs(
      wrap(
        event("UID:a", "SUMMARY:UTC", "DTSTART:20261224T090000Z", "DTEND:20261224T100000Z"),
        event(
          "UID:b",
          "SUMMARY:New York",
          "DTSTART;TZID=America/New_York:20261224T090000",
          "DURATION:PT45M",
        ),
        event("UID:c", "SUMMARY:Floating", "DTSTART:20261224T090000"),
        event(
          "UID:d",
          "SUMMARY:Two days",
          "DTSTART;VALUE=DATE:20261225",
          "DTEND;VALUE=DATE:20261227",
          "BEGIN:VALARM",
          "SUMMARY:alarm text",
          "END:VALARM",
        ),
      ),
      "Europe/Istanbul",
    );
    expect(events.map(({ title, start, end, allDay }) => [title, start, end, allDay])).toEqual([
      ["UTC", "2026-12-24T09:00:00.000Z", "2026-12-24T10:00:00.000Z", false],
      ["New York", "2026-12-24T14:00:00.000Z", "2026-12-24T14:45:00.000Z", false],
      ["Floating", "2026-12-24T06:00:00.000Z", "2026-12-24T07:00:00.000Z", false],
      ["Two days", "2026-12-25T00:00:00.000Z", "2026-12-26T00:00:00.000Z", true],
    ]);
  });

  it("refuses a file that is not a calendar or has too many events", () => {
    expect(() => parseIcs("hello", "UTC")).toThrow(IcsError);
    const many = Array.from({ length: ICS_MAX_EVENTS + 1 }, (_, i) =>
      event(`UID:${i}`, "SUMMARY:x", "DTSTART:20261224T090000Z"),
    );
    expect(() => parseIcs(wrap(...many), "UTC")).toThrow(
      expect.objectContaining({ reason: "tooManyEvents" }),
    );
  });
});
