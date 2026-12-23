import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { ReportScheduleDialog } from "./report-schedule-dialog";

afterEach(cleanup);

test("saves a schedule and says plainly that a run was not sent", async () => {
  const user = userEvent.setup();
  const stored = {
    reportId: "r1",
    frequency: "daily" as const,
    time: "09:00",
    weekday: null,
    monthDay: null,
    recipients: ["a@example.com", "b@example.com"],
    active: true,
    nextRunAt: "2026-12-24T06:00:00.000Z",
    runs: [
      {
        dueAt: "2026-12-23T06:00:00.000Z",
        ranAt: "2026-12-23T06:00:01.000Z",
        outcome: "not_sent" as const,
        reason: "no_mail_account",
      },
    ],
  };
  const actions = {
    schedule: vi.fn(async () => ({ ok: true as const, value: null })),
    saveSchedule: vi.fn(async () => ({ ok: true as const, value: stored })),
    removeSchedule: vi.fn(async () => ({ ok: true as const, value: null })),
  };
  render(<ReportScheduleDialog reportId="r1" isOpen onClose={vi.fn()} actions={actions} />);
  await user.type(screen.getByRole("textbox", { name: /Send to/ }), "a@example.com, b@example.com");
  await user.click(screen.getByRole("button", { name: "Save schedule" }));
  expect(actions.saveSchedule).toHaveBeenCalledWith(
    "r1",
    expect.objectContaining({ recipients: ["a@example.com", "b@example.com"], active: true }),
  );
  expect(await screen.findByText("Schedule saved.")).toBeTruthy();
  expect(screen.getByText(/not sent, because no mail account is connected\./)).toBeTruthy();
});
