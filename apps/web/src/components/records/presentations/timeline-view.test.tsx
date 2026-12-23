import type { WorkCalendar } from "@crm/core";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { defaultTimelineDates, TimelineView } from "./timeline-view";

// A Wednesday.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T09:00:00Z"), toFake: ["Date"] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const CALENDAR: WorkCalendar = {
  hours: { weekStartsOn: 1, workDays: [1, 2, 3, 4, 5], workStart: "09:00", workEnd: "18:00" },
  holidays: [],
};

async function setup(org: string) {
  const ctx = {
    orgId: `timeline-${org}`,
    orgSlug: "timeline",
    orgName: "Timeline",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const { fields } = await fixture.getModule("Campaigns");
  const add = (name: string, start: string | null, end: string | null) =>
    fixture.create("Campaigns", {
      Campaign_Name: name,
      Type: "Email",
      Start_Date: start,
      End_Date: end,
    });
  const over = await add("Over", "2026-12-14", "2026-12-18");
  const running = await add("Running", "2026-12-21", "2026-12-26");
  await add("Coming", "2026-12-28", null);
  await add("Undated", null, null);
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <TimelineView
        module="Campaigns"
        label="Campaigns"
        fields={fields}
        query={{
          viewId: "all-campaigns",
          page: 1,
          perPage: 10,
          sort: { field: "Created_Time", order: "desc" },
          filters: {
            groupOperator: "or",
            group: ["Over", "Running", "Coming", "Undated"].map((value) => ({
              field: "Campaign_Name",
              comparator: "equal" as const,
              value,
            })),
          },
        }}
        linkField="Campaign_Name"
        linkFieldLabel="Campaign Name"
        recordHref={(id) => `/record/${id}`}
        ownerNames={{}}
        workCalendar={CALENDAR}
        footer={{
          total: 4,
          page: 1,
          pageSize: 10,
          recordCount: 4,
          moreRecords: false,
          previousHref: null,
          nextHref: null,
        }}
      />
    </ApiProvider>,
  );
  await screen.findByRole("listitem", { name: "Running" });
  return { fixture, over, running };
}
const bar = (name: string) =>
  screen.getByRole("listitem", { name }).querySelector<HTMLElement>(".timeline-bar") as HTMLElement;

test("bars carry the state of the record; records without a start are only counted", async () => {
  await setup("bars");
  const color = (name: string) => bar(name).style.getPropertyValue("--timeline-color");
  expect(color("Over")).toBe("var(--color-success)");
  expect(color("Running")).toBe("var(--color-accent-blue)");
  expect(color("Coming")).toBe("var(--color-accent-yellow)");
  expect(bar("Coming").dataset.openEnd).toBe("true");
  expect(bar("Coming").title).toContain("No end date");
  expect(screen.queryByRole("listitem", { name: "Undated" })).toBeNull();
  expect(screen.getByText(/Not shown on this page: 1/)).toBeTruthy();
  // The weeks before, of and after today are on the scale with their own counts.
  expect(screen.getAllByTitle("On this page: 1 started, 1 ended")).toHaveLength(2);
  expect(screen.getAllByTitle("On this page: 1 started, 0 ended")).toHaveLength(1);
});

test("the ends move by a day with the keyboard and are stored", async () => {
  const { fixture, running } = await setup("move");
  const end = screen.getByRole("button", { name: "Change the end of Running" });
  fireEvent.keyDown(end, { key: "ArrowRight" });
  await waitFor(async () =>
    expect((await fixture.get("Campaigns", running.id)).fields).toMatchObject({
      Start_Date: "2026-12-21",
      End_Date: "2026-12-27",
    }),
  );
});

test("dragging a bar moves both of its dates", async () => {
  const { fixture, over } = await setup("drag");
  // Eight weeks on 560 pixels: ten pixels a day.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 560,
  } as DOMRect);
  fireEvent.pointerDown(bar("Over"), { button: 0, clientX: 100 });
  fireEvent.pointerMove(window, { clientX: 131 });
  fireEvent.pointerUp(window);
  await waitFor(async () =>
    expect((await fixture.get("Campaigns", over.id)).fields).toMatchObject({
      Start_Date: "2026-12-17",
      End_Date: "2026-12-21",
    }),
  );
  vi.restoreAllMocks();
});

test("working days only marks a day off and names two dates in the settings", async () => {
  await setup("working");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Timeline settings" }));
  const dialog = await screen.findByRole("dialog", { name: "Timeline settings" });
  const [start, end] = ["Start Date", "End Date"].map(
    (name) => within(dialog).getByRole("combobox", { name }) as HTMLSelectElement,
  );
  expect([start?.value, end?.value]).toEqual(["Start_Date", "End_Date"]);
  await user.selectOptions(end as HTMLSelectElement, "Start_Date");
  expect(within(dialog).getByRole("alert").textContent).toBe("Choose two different dates.");
  await user.selectOptions(end as HTMLSelectElement, "End_Date");
  await user.click(within(dialog).getByRole("radio", { name: "Working Days Only" }));
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  // Saturday the 26th is drawn on Friday.
  await waitFor(() => expect(bar("Running").title).toMatch(/End Date: .*25.*\*/));
});

test("a module starts with its own planned dates", async () => {
  const fixture = createFixtureRecordService({
    orgId: "timeline-defaults",
    orgSlug: "timeline",
    orgName: "Timeline",
    userId: "author",
    role: "admin",
  });
  const of = async (module: string) =>
    defaultTimelineDates((await fixture.getModule(module)).fields);
  expect(await of("Deals")).toEqual({ start: "Created_Time", end: "Closing_Date" });
  expect(await of("Campaigns")).toEqual({ start: "Start_Date", end: "End_Date" });
  expect(await of("Tasks")).toEqual({ start: "Created_Time", end: "Due_Date" });
  for (const module of ["Leads", "Vendors", "Price_Books", "Sales_Orders", "Purchase_Orders"]) {
    const { start, end } = await of(module);
    expect(start && end && start !== end, module).toBeTruthy();
  }
});
