import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/api/client/fetch", () => ({ apiFetch: api.fetch }));
vi.mock("@/lib/api/client/provider", () => ({ useOrgSlug: () => "org" }));

import { UpcomingActions } from "./upcoming-actions";

afterEach(cleanup);

const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <UpcomingActions
        module="Leads"
        recordId="1"
        format={{ locale: "en-US", timeZone: "Europe/Istanbul" } as never}
      />
    </QueryClientProvider>,
  );

it("names the time, the actions and the rule", async () => {
  api.fetch.mockResolvedValue({
    upcoming_actions: [
      {
        id: "a",
        ruleName: "Follow up",
        dueAt: "2026-12-29T09:00:00.000Z",
        actions: ["email", "create_task"],
      },
    ],
  });
  show();
  const item = await screen.findByRole("listitem");
  expect(item.textContent).toContain("Dec 29, 2026");
  expect(item.textContent).toContain("Email notification, Create task");
  expect(item.textContent).toContain("Follow up");
  expect(api.fetch).toHaveBeenCalledWith("org", "/crm/v2.1/Leads/1/upcoming_actions");
});

it("says when nothing waits and when it could not be read", async () => {
  api.fetch.mockResolvedValue({ upcoming_actions: [] });
  show();
  await screen.findByText("No automated action is waiting for this record.");
  cleanup();
  api.fetch.mockRejectedValue(new Error("down"));
  show();
  await screen.findByText("The upcoming actions could not be loaded. Please try again.");
});
