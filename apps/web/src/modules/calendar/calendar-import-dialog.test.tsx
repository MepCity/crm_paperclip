import type { RecordService } from "@crm/core/records";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { CalendarImportDialog } from "./calendar-import-dialog";

afterEach(cleanup);

test("says how many events of a file have no readable date", async () => {
  render(
    <CalendarImportDialog
      isOpen
      onClose={vi.fn()}
      onImported={vi.fn()}
      service={{} as RecordService}
      ownerId="user-1"
      timeZone="Europe/Istanbul"
    />,
  );
  const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
  const file = [
    "BEGIN:VCALENDAR",
    ...event("DTSTART:20270105T090000Z", "SUMMARY:Good"),
    ...event("DTSTART:20271345T250000Z", "SUMMARY:Broken"),
    ...event("STATUS:CANCELLED", "DTSTART:20270106T090000Z", "SUMMARY:Cancelled"),
    "END:VCALENDAR",
  ].join("\r\n");
  await userEvent.upload(screen.getByLabelText("Calendar file"), new File([file], "a.ics"));
  expect(await screen.findByText("1 event found.")).toBeTruthy();
  expect(screen.getByText("1 event has no readable date and is left out.")).toBeTruthy();
});
