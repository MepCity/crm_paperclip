import { expandRecurrence } from "@crm/core/calendar/recurrence";
import { describe, expect, it } from "vitest";
import { ICS_MAX_EVENTS, IcsError, meetingsToIcs, parseIcs, readIcs } from "./ics";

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

  const zoneOf = (id: string) =>
    [
      "BEGIN:VTIMEZONE",
      `TZID:${id}`,
      "BEGIN:STANDARD",
      "DTSTART:16010101T030000",
      "TZOFFSETFROM:+0200",
      "TZOFFSETTO:+0100",
      "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10",
      "END:STANDARD",
      "BEGIN:DAYLIGHT",
      "DTSTART:16010101T020000",
      "TZOFFSETFROM:+0100",
      "TZOFFSETTO:+0200",
      "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3",
      "END:DAYLIGHT",
      "END:VTIMEZONE",
    ].join("\r\n");
  const startsIn = (id: string, ...walls: string[]) =>
    parseIcs(
      wrap(zoneOf(id), ...walls.map((wall) => event(`DTSTART;TZID=${id}:${wall}`, "SUMMARY:x"))),
      "Europe/Istanbul",
    ).map(({ start }) => start);

  it("reads the zones a file defines under names of its own, summer and winter", () => {
    expect(
      startsIn(
        "W. Europe Standard Time",
        "20270108T090000",
        "20270708T090000",
        "20270328T015900",
        "20270328T030000",
        "20271031T040000",
      ),
    ).toEqual([
      "2027-01-08T08:00:00.000Z",
      "2027-07-08T07:00:00.000Z",
      "2027-03-28T00:59:00.000Z",
      "2027-03-28T01:00:00.000Z",
      "2027-10-31T03:00:00.000Z",
    ]);
    expect(startsIn("/vendor.example/2026/America/New_York", "20270108T090000")).toEqual([
      "2027-01-08T14:00:00.000Z",
    ]);
  });

  it("skips an event at a time that does not exist and keeps the others", () => {
    const read = parseIcs(
      wrap(
        event("DTSTART:20270105T090000Z", "SUMMARY:good"),
        event("DTSTART:20271345T250000Z", "SUMMARY:month 13"),
        event("DTSTART:20270105T990000", "SUMMARY:hour 99"),
        event("DTSTART;VALUE=DATE:20270230", "SUMMARY:30 February"),
        event("STATUS:CANCELLED", "DTSTART:20270105T090000Z", "SUMMARY:called off"),
      ),
      "Europe/Istanbul",
    );
    expect(read.map(({ title }) => title)).toEqual(["good"]);
  });

  it("keeps a repeat meetings can have, and says when they cannot", () => {
    const rules = (...lines: string[]) =>
      parseIcs(wrap(...lines), "Europe/Istanbul").map(({ repeats, rule }) => [repeats, rule]);
    const at = (...lines: string[]) => event("UID:s", "DTSTART:20270111T090000Z", ...lines);
    expect(rules(at("RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=MO"))).toEqual([
      [true, "FREQ=WEEKLY;COUNT=4;BYDAY=MO"],
    ]);
    // 22:00 UTC on 31 January is already 1 February in Istanbul, but before that day's meeting.
    expect(rules(at("RRULE:FREQ=DAILY;UNTIL=20270131T220000Z"))).toEqual([
      [true, "FREQ=DAILY;UNTIL=20270131"],
    ]);
    // A meeting that starts at the very end still takes place; one a second later does not.
    expect(rules(at("RRULE:FREQ=DAILY;UNTIL=20270131T090000Z"))).toEqual([
      [true, "FREQ=DAILY;UNTIL=20270131"],
    ]);
    expect(rules(at("RRULE:FREQ=DAILY;UNTIL=20270131T085959Z"))).toEqual([
      [true, "FREQ=DAILY;UNTIL=20270130"],
    ]);
    expect(rules(at("RRULE:FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=11"))).toEqual([[true, "FREQ=YEARLY"]]);
    expect(rules(at("RRULE:FREQ=HOURLY"))).toEqual([[true, null]]);
    expect(rules(at("RRULE:FREQ=WEEKLY", "EXDATE:20270118T090000Z"))).toEqual([[true, null]]);
    expect(
      rules(
        at("RRULE:FREQ=WEEKLY"),
        event("UID:s", "RECURRENCE-ID:20270118T090000Z", "DTSTART:20270119T090000Z"),
      ),
    ).toEqual([
      [true, null],
      [false, null],
    ]);
    // Monday evening in New York is Tuesday here: "every Monday" would be a day off.
    expect(
      rules(event("DTSTART;TZID=America/New_York:20270111T200000", "RRULE:FREQ=WEEKLY;BYDAY=MO")),
    ).toEqual([[true, null]]);
    expect(rules(at())).toEqual([[false, null]]);
  });

  it("distinguishes standard skipped months from the calendar rule for clamped dates", () => {
    const meetings = parseIcs(
      wrap(
        event("UID:skip", "DTSTART;VALUE=DATE:20270131", "RRULE:FREQ=MONTHLY;COUNT=4"),
        event(
          "UID:clamp",
          "DTSTART;VALUE=DATE:20270130",
          "RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1;COUNT=4",
        ),
      ),
      "UTC",
    );
    expect(meetings.map(({ rule }) => rule)).toEqual([
      "FREQ=MONTHLY;COUNT=4;BYMONTHDAY=31;BYSETPOS=1",
      "FREQ=MONTHLY;BYMONTHDAY=30;COUNT=4",
    ]);
  });

  it("keeps the local monthly date and skips short months after a UTC date change", () => {
    const [meeting] = parseIcs(
      wrap(event("DTSTART:20270130T220000Z", "RRULE:FREQ=MONTHLY;COUNT=2")),
      "Europe/Istanbul",
    );
    expect(meeting).toMatchObject({
      start: "2027-01-30T22:00:00.000Z",
      rule: "FREQ=MONTHLY;COUNT=2;BYMONTHDAY=31;BYSETPOS=1",
    });
    expect(
      expandRecurrence({
        rrule: meeting?.rule ?? "",
        start: "2027-01-31T01:00",
        windowStart: "2027-01-31T01:00",
        windowEnd: "2027-05-01T00:00",
      }),
    ).toEqual(["2027-01-31T01:00", "2027-03-31T01:00"]);
  });

  it("repeats across a date change only on the days the file means", () => {
    const rule = (start: string, repeat: string) =>
      parseIcs(wrap(event(`DTSTART:${start}`, `RRULE:${repeat}`)), "Europe/Istanbul")[0]?.rule;
    // 22:00 UTC is 01:00 of the next day in Istanbul.
    for (const named of [
      "FREQ=MONTHLY;BYDAY=2MO;COUNT=3",
      "FREQ=MONTHLY;BYMONTHDAY=11;COUNT=3",
      "FREQ=WEEKLY;BYDAY=MO",
      "FREQ=WEEKLY;BYDAY=MO,TU;COUNT=4",
    ])
      expect(rule("20270111T220000Z", named)).toBeNull();
    // The day after the 30th is not the same day of every month.
    expect(rule("20270130T220000Z", "FREQ=MONTHLY")).toBeNull();
    expect(rule("20270228T220000Z", "FREQ=YEARLY")).toBeNull();
    for (const same of ["FREQ=DAILY;COUNT=1000", "FREQ=WEEKLY;COUNT=4", "FREQ=MONTHLY;COUNT=9"])
      expect(rule("20270111T220000Z", same)).toBe(same);
    expect(rule("20270111T220000Z", "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=11")).toBe("FREQ=YEARLY");
    expect(rule("20270111T220000Z", "FREQ=WEEKLY;UNTIL=20270201T220000Z")).toBe(
      "FREQ=WEEKLY;UNTIL=20270202",
    );
  });

  it("repeats only at the moments of the file, none missing and none added", () => {
    const rule = (start: string, repeat: string, zone = "Europe/Istanbul") =>
      parseIcs(wrap(event(`DTSTART${start}`, `RRULE:${repeat}`)), zone)[0]?.rule;
    // On 29 January and 1 March here: the file skips the February that has no 29th there.
    expect(rule(":20270128T220000Z", "FREQ=MONTHLY;UNTIL=20270228T220000Z")).toBeNull();
    // The last one would start after the end, though on its day.
    expect(rule(":20270111T220000Z", "FREQ=WEEKLY;UNTIL=20270118T213000Z")).toBe(
      "FREQ=WEEKLY;UNTIL=20270118",
    );
    expect(rule(":20270111T220000Z", "FREQ=WEEKLY;UNTIL=20270118T220000Z")).toBe(
      "FREQ=WEEKLY;UNTIL=20270119",
    );
    // The clock of one side changes on 28 March, the other's does not.
    expect(rule(":20270322T223000Z", "FREQ=WEEKLY;BYDAY=MO;COUNT=3", "Europe/Berlin")).toBeNull();
    expect(rule(":20270322T223000Z", "FREQ=WEEKLY;BYDAY=MO;COUNT=1", "Europe/Berlin")).toBe(
      "FREQ=WEEKLY;BYDAY=MO;COUNT=1",
    );
    const berlin = ";TZID=Europe/Berlin:20270322T223000";
    expect(rule(berlin, "FREQ=WEEKLY;COUNT=3", "Europe/Berlin")).toBe("FREQ=WEEKLY;COUNT=3");
    expect(rule(berlin, "FREQ=WEEKLY;COUNT=3")).toBeNull();
    // An end without a zone is on the clock of the start.
    expect(rule(berlin, "FREQ=WEEKLY;UNTIL=20270405T223000", "Europe/Berlin")).toBe(
      "FREQ=WEEKLY;UNTIL=20270405",
    );
    // Meetings repeat at whole minutes, and the last one here would be a second late.
    expect(rule(":20270101T090030Z", "FREQ=DAILY;UNTIL=20270131T090029Z")).toBeNull();
    // At the end itself the file has a meeting that starts an hour later here.
    expect(rule(":20271030T090000Z", "FREQ=DAILY;UNTIL=20271031T090000Z", "Europe/Berlin")).toBe(
      null,
    );
    expect(rule(":20271029T090000Z", "FREQ=DAILY;UNTIL=20271030T090000Z", "Europe/Berlin")).toBe(
      "FREQ=DAILY;UNTIL=20271030",
    );
    const day = ";VALUE=DATE:20270129";
    expect(rule(day, "FREQ=DAILY;UNTIL=20270131")).toBe("FREQ=DAILY;UNTIL=20270131");
    expect(rule(day, "FREQ=DAILY;UNTIL=20270130T210000Z")).toBe("FREQ=DAILY;UNTIL=20270131");
    // Istanbul stopped changing its clock in 2016, long after the first dates.
    const old = "FREQ=DAILY;COUNT=2000";
    expect(rule(";TZID=Europe/Berlin:20130105T100000", old, "Europe/Istanbul")).toBeNull();
  });

  it("decides on the clock that series of the organization run by", () => {
    const file = wrap(event("DTSTART:20270322T223000Z", "RRULE:FREQ=WEEKLY;COUNT=3"));
    expect(readIcs(file, "Europe/Berlin", "Europe/Istanbul").events[0]?.rule).toBe(
      "FREQ=WEEKLY;COUNT=3",
    );
    expect(readIcs(file, "Europe/Istanbul", "Europe/Berlin").events[0]?.rule).toBeNull();
  });

  it("compares the same time on both clocks when they start in different years", () => {
    for (const [start, zone] of [
      ["20271231T220000Z", "Europe/Istanbul"],
      ["20280101T030000Z", "America/Bogota"],
    ] as const)
      for (const repeat of [
        "FREQ=DAILY",
        "FREQ=WEEKLY",
        "FREQ=WEEKLY;INTERVAL=3",
        "FREQ=DAILY;COUNT=9",
      ])
        expect(
          readIcs(wrap(event(`DTSTART:${start}`, `RRULE:${repeat}`)), zone, zone).events[0]?.rule,
          `${start} ${repeat}`,
        ).toBe(repeat);
  });

  it("does not cut an emoji in two where a long line is folded", () => {
    for (let lead = 60; lead < 72; lead++) {
      const title = `${"a".repeat(lead)}🎉🎉 İstanbul`;
      const file = meetingsToIcs(
        [{ id: "m", fields: { Event_Title: title, Start_DateTime: "2026-12-24T09:00:00.000Z" } }],
        now,
        "crm.test",
      );
      // The file is written as UTF-8, where half a character is lost.
      const saved = new TextDecoder().decode(new TextEncoder().encode(file));
      expect(parseIcs(saved, "UTC")[0]?.title).toBe(title);
    }
  });

  it("reads a hostile line of a million separators quickly", () => {
    const started = performance.now();
    parseIcs(wrap(event(`DTSTART${";".repeat(900_000)}:20270105T090000Z`)), "UTC");
    expect(performance.now() - started).toBeLessThan(3_000);
  }, 10_000);
});
