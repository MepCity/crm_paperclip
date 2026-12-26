import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { apiFetch } from "@/lib/api/client/fetch";
import { NOTIFICATION_ARRIVED } from "@/lib/display/events";
import { NotificationBell } from "./notification-bell";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/api/client/fetch", () => ({
  apiFetch: vi.fn(async (_org: string, path: string) =>
    path.endsWith("unseen_count")
      ? { count: 0 }
      : {
          items: [
            {
              id: "api-limit",
              kind: "api_usage_threshold",
              actor: null,
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: { percent: 80, used: 8, limit: 10 },
            },
            {
              id: "task-assigned",
              kind: "task_assigned",
              actor: null,
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: { recordModule: "Tasks", recordId: "11" },
            },
            {
              id: "n1",
              kind: "activity_reminder",
              actor: null,
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: {
                recordModule: "Tasks",
                recordId: "1",
                title: "Write offer",
                startsAt: "2026-12-24",
                emailNotSent: true,
              },
            },
            {
              id: "n2",
              kind: "approval_assigned",
              actor: { id: "u1", name: "Rep" },
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: { recordModule: "Leads", recordId: "2", requestId: "r1" },
            },
            {
              id: "n3",
              kind: "approval_decided",
              actor: { id: "u2", name: "Boss" },
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: {
                recordModule: "Leads",
                recordId: "2",
                requestId: "r1",
                outcome: "rejected",
              },
            },
            ...["Leads", "CustomModule1"].map((recordModule) => ({
              id: `shared-${recordModule}`,
              kind: "record_shared",
              actor: { id: "u1", name: "Rep" },
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: { recordModule, recordId: "9" },
            })),
            {
              id: "n5",
              kind: "signal",
              signalId: "s1",
              actor: null,
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: {},
              signal: {
                id: "s1",
                source: "call_missed",
                custom: null,
                record: { module: "Contacts", id: "3", name: "Ada Yılmaz" },
                cause: { module: "Calls", id: "4", name: "Call back" },
                subject: "",
                message: "",
                actions: [],
                raisedAt: "2026-12-23T06:00:00.000Z",
              },
            },
            {
              id: "n4",
              kind: "review_decided",
              actor: { id: "u2", name: "Boss" },
              seenAt: "x",
              readAt: null,
              createdAt: "2026-12-23T06:00:00.000Z",
              subject: {
                recordModule: "Leads",
                recordId: "2",
                requestId: "r2",
                outcome: "approved",
              },
            },
          ],
        },
  ),
}));

afterEach(cleanup);

test("a reminder names the activity and its day and says that no email was sent", async () => {
  render(<NotificationBell orgSlug="org" />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Signals" }));
  const item = await screen.findByRole("button", { name: /Reminder: Write offer/ });
  expect(item.textContent).toContain("2026");
  expect(item.textContent).toContain("The email was not sent");
});

test("the bell identifies an assigned task", async () => {
  render(<NotificationBell orgSlug="org" />);
  await userEvent.click(screen.getByRole("button", { name: "Signals" }));
  expect(await screen.findByRole("button", { name: "A task was assigned to you" })).toBeTruthy();
});

test("an API credit notice gives the usage and opens the API dashboard", async () => {
  render(<NotificationBell orgSlug="org" />);
  await userEvent.click(screen.getByRole("button", { name: "Signals" }));
  await userEvent.click(
    await screen.findByRole("button", {
      name: "API usage reached the 80% threshold: 8 of 10 daily credits used.",
    }),
  );
  expect(push).toHaveBeenCalledWith("/crm/org/settings/api");
});

test("approval and review notifications are sentences, never their internal kind", async () => {
  render(<NotificationBell orgSlug="org" />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Signals" }));
  expect(
    await screen.findByRole("button", { name: /Rep sent a record for your approval/ }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: /Boss rejected your record/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Boss approved your record in review/ })).toBeTruthy();
  expect(screen.queryByText(/approval_|review_/)).toBeNull();
  expect(
    screen.getByRole("button", { name: /Rep shared a record with you \(Lead\)/ }),
  ).toBeTruthy();
  expect(screen.getByText("Rep shared a record with you")).toBeTruthy();
});

test("a signal names the record, and the tab asks for signals only", async () => {
  const user = userEvent.setup();
  render(<NotificationBell orgSlug="org" />);
  await user.click(screen.getByRole("button", { name: "Signals" }));
  const item = await screen.findByRole("button", { name: /Missed call/ });
  expect(item.textContent).toContain("Ada Yılmaz · Call back");
  await user.click(screen.getByRole("button", { name: "Signals" }));
  expect(vi.mocked(apiFetch)).toHaveBeenCalledWith("org", "/crm/v2.2/notifications?kind=signal");
  expect(screen.getByRole("button", { name: "Choose signals" })).toBeTruthy();
  // Following it closes the panel, which would cover the record.
  await user.click(await screen.findByRole("button", { name: /Missed call/ }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("a growing count is announced to the page, the first one is not", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const heard = vi.fn();
  window.addEventListener(NOTIFICATION_ARRIVED, heard);
  let count = 2;
  const original = vi.mocked(apiFetch).getMockImplementation();
  vi.mocked(apiFetch).mockImplementation(async () => ({ count }) as never);
  render(<NotificationBell orgSlug="acme" />);
  await waitFor(() => expect(apiFetch).toHaveBeenCalled());
  expect(heard).not.toHaveBeenCalled();
  count = 3;
  await vi.advanceTimersByTimeAsync(31_000);
  expect(heard).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(31_000);
  expect(heard).toHaveBeenCalledOnce();
  window.removeEventListener(NOTIFICATION_ARRIVED, heard);
  if (original) vi.mocked(apiFetch).mockImplementation(original);
  vi.useRealTimers();
});
