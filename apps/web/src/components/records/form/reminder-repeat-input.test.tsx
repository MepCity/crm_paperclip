import { expandRecurrence } from "@crm/core/calendar/recurrence";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { validateRecordForm } from "./form-validation";
import { ReminderInput } from "./reminder-input";
import { RepeatInput } from "./repeat-input";

afterEach(cleanup);

function setup(
  Input: typeof ReminderInput | typeof RepeatInput,
  initial: FieldValue = null,
  dueDate?: string | null,
  timeZone = DEFAULT_FORMAT.timeZone,
) {
  const change = vi.fn();
  function Harness() {
    const [value, setValue] = useState<FieldValue>(initial);
    return (
      <Input
        label="Example"
        value={value}
        dueDate={dueDate}
        onChange={(next) => {
          setValue(next);
          change(next);
        }}
      />
    );
  }
  render(
    <FormatProvider format={{ ...DEFAULT_FORMAT, timeZone }}>
      <Harness />
    </FormatProvider>,
  );
  const user = userEvent.setup();
  return {
    user,
    last: () => change.mock.calls.at(-1)?.[0],
    choose: async (label: string, option: string) => {
      await user.click(screen.getByRole("button", { name: new RegExp(label) }));
      await user.click(screen.getByRole("option", { name: option }));
    },
  };
}

describe("ReminderInput", () => {
  test("adds and removes email without moving an existing reminder", async () => {
    const { user, last, choose } = setup(ReminderInput, {
      ALARM: "FREQ=DAILY;ACTION=POPUP;TRIGGER=-P2D;TIME=14:30",
    });
    const email = screen.getByRole<HTMLInputElement>("checkbox", { name: "Remind by email" });
    expect(email.checked).toBe(false);
    await user.click(email);
    expect(last()).toEqual({ ALARM: "FREQ=DAILY;ACTION=EMAILANDPOPUP;TRIGGER=-P2D;TIME=14:30" });
    await choose("^Remind", "On a chosen date");
    await user.click(email);
    expect(last()).toEqual({ ALARM: "FREQ=DAILY;ACTION=POPUP;TRIGGER=DATE-TIME:" });
  });

  test("stores the day, the time, the repetition and the way of notifying", async () => {
    const { user, last, choose } = setup(ReminderInput);
    await user.click(screen.getByRole("switch", { name: "Example" }));
    await choose("Notify by", "Pop-up");
    await choose("^Remind", "2 days before");
    const time = screen.getByRole("textbox", { name: "Time" });
    await user.clear(time);
    await user.type(time, "14:3");
    // Keep the unfinished time in the form so that validation can refuse the save.
    expect(last()).toEqual({ ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P2D;TIME=" });
    await user.type(time, "0");
    await choose("Repeat reminder", "Every day");
    await choose("Notify by", "Email");
    expect(last()).toEqual({ ALARM: "FREQ=DAILY;ACTION=EMAIL;TRIGGER=-P2D;TIME=14:30" });
    await user.click(screen.getByRole("switch", { name: "Example" }));
    expect(last()).toBeNull();
  });

  test("starts by email on the due day at the coming quarter hour, and explains the pop-up fallback", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T09:05:30Z") });
    try {
      const { user, last } = setup(ReminderInput, null, "2026-12-24");
      await user.click(screen.getByRole("switch", { name: "Example" }));
      const stored = String((last() as { ALARM: string }).ALARM);
      expect(stored).toMatch(/^FREQ=NONE;ACTION=EMAIL;TRIGGER=DATE-TIME:2026-12-24T/);
      expect(new Date(stored.split("DATE-TIME:")[1] ?? "").toISOString()).toBe(
        "2026-12-24T09:15:00.000Z",
      );
      expect(
        screen.getByText(/If email cannot be sent, the reminder arrives as a pop-up/),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: /Repeat reminder/ })).toBeTruthy();
      cleanup();
      // Due today: the coming quarter hour itself, also just before midnight.
      vi.setSystemTime(new Date("2026-12-10T20:50:00Z"));
      const today = setup(ReminderInput, null, "2026-12-10");
      await today.user.click(screen.getByRole("switch", { name: "Example" }));
      expect(today.last()).toEqual({
        ALARM: "FREQ=NONE;ACTION=EMAIL;TRIGGER=DATE-TIME:2026-12-10T21:00:00.000Z",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("without a due date there is only a date, a time and the way of notifying", async () => {
    const { user, last } = setup(ReminderInput, null, null);
    await user.click(screen.getByRole("switch", { name: "Example" }));
    expect(String((last() as { ALARM: string }).ALARM)).toContain("TRIGGER=DATE-TIME:");
    expect(screen.queryByRole("button", { name: /^Remind/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Repeat reminder/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Notify by/ })).toBeTruthy();
  });

  test("an unfinished date is reported instead of dropping the reminder", async () => {
    const { last, choose } = setup(ReminderInput, {
      ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=09:00",
    });
    await choose("^Remind", "On a chosen date");
    expect(screen.getByRole("switch", { name: "Example" })).toBeTruthy();
    const field = { apiName: "Remind_At", label: "Reminder", dataType: "ALARM" } as FieldDefinition;
    expect(validateRecordForm([field], { Remind_At: last() }, (item) => item.label)).toHaveProperty(
      "Remind_At",
    );
  });
});

describe("RepeatInput", () => {
  test("retains the rule's hidden parts when editing its interval or end", async () => {
    const { user, last, choose } = setup(RepeatInput, {
      RRULE: "FREQ=MONTHLY;BYMONTHDAY=31;BYSETPOS=1;WKST=SU;COUNT=4",
    });
    const count = screen.getByRole("textbox", { name: "Number of times" });
    await user.clear(count);
    await user.type(count, "3");
    expect(last()).toEqual({
      RRULE: "FREQ=MONTHLY;BYMONTHDAY=31;BYSETPOS=1;WKST=SU;COUNT=3",
    });
    expect(
      expandRecurrence({
        rrule: last().RRULE,
        start: "2027-01-31T00:00",
        windowStart: "2027-01-31T00:00",
        windowEnd: "2027-06-01T00:00",
      }),
    ).toEqual(["2027-01-31T00:00", "2027-03-31T00:00", "2027-05-31T00:00"]);

    const interval = screen.getByRole("textbox", { name: "Every how many months" });
    await user.clear(interval);
    await user.type(interval, "2");
    expect(last().RRULE).toContain("BYMONTHDAY=31;BYSETPOS=1;WKST=SU");
    expect(last().RRULE).toContain("INTERVAL=2");
    await choose("^Ends", "Never");
    expect(last()).toEqual({ RRULE: "FREQ=MONTHLY;BYMONTHDAY=31;BYSETPOS=1;WKST=SU;INTERVAL=2" });
    await choose("^Repeats", "Weekly");
    expect(last()).toEqual({ RRULE: "FREQ=WEEKLY;INTERVAL=2" });
  });

  test("stores weekdays and an end after a number of times", async () => {
    const { user, last, choose } = setup(RepeatInput);
    await user.click(screen.getByRole("switch", { name: "Example" }));
    await choose("^Repeats", "Weekly");
    await user.click(screen.getByRole("button", { name: "Thursday" }));
    await user.click(screen.getByRole("button", { name: "Monday" }));
    await choose("^Ends", "After a number of times");
    const count = screen.getByRole("textbox", { name: "Number of times" });
    await user.clear(count);
    await user.type(count, "4");
    expect(last()).toEqual({ RRULE: "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TH;COUNT=4" });
  });

  test.each([
    ["Europe/Istanbul", "2026-11-10T21:30:00Z", "20261211"],
    ["America/Los_Angeles", "2026-11-11T03:30:00Z", "20261210"],
    ["Pacific/Kiritimati", "2026-11-10T12:00:00Z", "20261211"],
  ])("ends a month after today by the clock of the person: %s at %s", async (zone, now, until) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    try {
      const { user, last, choose } = setup(RepeatInput, null, undefined, zone);
      await user.click(screen.getByRole("switch", { name: "Example" }));
      await choose("^Ends", "On a date");
      expect(last()).toEqual({ RRULE: `FREQ=DAILY;INTERVAL=1;UNTIL=${until}` });
    } finally {
      vi.useRealTimers();
    }
  });

  test("keeps the last full date while another one is typed", async () => {
    const { user, last } = setup(RepeatInput, {
      RRULE: "FREQ=MONTHLY;INTERVAL=1;BYDAY=2TU;UNTIL=20270131",
    });
    const until = screen.getByRole("textbox", { name: "Last date" });
    expect((until as HTMLInputElement).value).toBe("31.01.2027");
    await user.clear(until);
    await user.type(until, "28.02.2027");
    expect(last()).toEqual({ RRULE: "FREQ=MONTHLY;INTERVAL=1;BYDAY=2TU;UNTIL=20270228" });
  });
});

test.each([
  ["Recurring_Activity", "RRULE", { RRULE: "FREQ=DAILY;INTERVAL=1" }],
  ["Remind_At", "ALARM", { ALARM: "FREQ=NONE;ACTION=POPUP;TRIGGER=-P1D;TIME=09:00" }],
] as const)("%s asks for the due date it counts from", (apiName, dataType, value) => {
  const fields = [
    { apiName: "Due_Date", label: "Due Date", dataType: "date" },
    { apiName, label: apiName, dataType },
  ] as FieldDefinition[];
  const errors = (due: string | null) =>
    validateRecordForm(fields, { Due_Date: due, [apiName]: value }, (item) => item.label);
  expect(errors(null)).toHaveProperty("Due_Date");
  expect(errors("2026-12-24")).toEqual({});
});
