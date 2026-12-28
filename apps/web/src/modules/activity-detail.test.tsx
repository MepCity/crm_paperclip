import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { ActivitySidePanel } from "./activity-detail";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const empty = { data: undefined, isLoading: false, isError: false };
const queries = vi.hoisted(() => ({ deals: vi.fn(), activities: vi.fn() }));
vi.mock("@/lib/api/client/hooks", () => ({
  useRecord: () => ({ data: { id: "c1", fields: { Full_Name: "Ada" } } }),
  useModule: () => ({ data: { fields: [] } }),
  useViews: () => ({ data: [{ id: "v", isDefault: true }] }),
  useAllRecordPages: () => queries.deals() ?? empty,
  useUsers: () => empty,
}));
vi.mock("@/lib/records/use-parent-activities", () => ({
  useParentActivities: () =>
    queries.activities() ?? {
      isLoading: false,
      isError: false,
      closed: [],
      open: [
        {
          kind: "task",
          count: 2,
          rows: [
            { id: "t1", subject: "Call back", href: "/tab/Tasks/t1" },
            { id: "t2", subject: "Send quote", href: "/tab/Tasks/t2" },
          ],
        },
        { kind: "meeting", count: 0, rows: [] },
        { kind: "call", count: 0, rows: [] },
      ],
    },
}));

afterEach(cleanup);

test("opening a non-empty group lists its live rows", () => {
  render(
    <ActivitySidePanel
      orgSlug="org"
      record={
        { id: "a1", fields: { Who_Id: { id: "c1", name: "Ada", module: "Contacts" } } } as never
      }
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Tasks/ }));
  expect(screen.getByRole("link", { name: "Call back" }).getAttribute("href")).toBe(
    "/tab/Tasks/t1",
  );
  expect(screen.getByRole("link", { name: "Send quote" })).toBeTruthy();
});

test("waits for deals and activities before showing empty states or counts", () => {
  queries.deals.mockReturnValueOnce({ ...empty, isLoading: true });
  queries.activities.mockReturnValueOnce({ isLoading: true, isError: false, open: [] });
  const record = {
    id: "a1",
    fields: { Who_Id: { id: "c1", name: "Contact", module: "Contacts" } },
  };
  const { rerender } = render(<ActivitySidePanel orgSlug="org" record={record} />);
  const deals = within(screen.getByRole("region", { name: "Deal Summary" }));
  const activities = within(screen.getByRole("region", { name: "Open Activities" }));
  expect(deals.getByRole("status").textContent).toBe("Loading...");
  expect(deals.queryByText("No Deals found")).toBeNull();
  expect(activities.getByRole("status").textContent).toBe("Loading...");
  expect(activities.queryByRole("button", { name: /Tasks/ })).toBeNull();

  queries.deals.mockReturnValueOnce({ ...empty, isError: true });
  rerender(<ActivitySidePanel orgSlug="org" record={record} />);
  expect(deals.getByText("Unable to load records.")).toBeTruthy();
  expect(activities.getByRole("button", { name: /Tasks\s*2/ })).toBeTruthy();

  queries.activities.mockReturnValueOnce({ isLoading: false, isError: true, open: [] });
  rerender(<ActivitySidePanel orgSlug="org" record={record} />);
  expect(activities.getByText("Unable to load records.")).toBeTruthy();
  expect(activities.queryByRole("button", { name: /Tasks/ })).toBeNull();
});
