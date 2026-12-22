import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { NotificationBell } from "./notification-bell";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/client/fetch", () => ({
  apiFetch: vi.fn(async (_org: string, path: string) =>
    path.endsWith("unseen_count")
      ? { count: 0 }
      : {
          items: [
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
          ],
        },
  ),
}));

afterEach(cleanup);

test("a reminder names the activity and its day and says that no email was sent", async () => {
  render(<NotificationBell orgSlug="org" />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Notifications" }));
  const item = await screen.findByRole("button", { name: /Reminder: Write offer/ });
  expect(item.textContent).toContain("2026");
  expect(item.textContent).toContain("The email was not sent");
});
