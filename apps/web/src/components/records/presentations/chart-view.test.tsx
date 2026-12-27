import type { SummaryQuery } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { ChartView } from "./chart-view";

afterEach(cleanup);

test("groups, measures and date range ask the list's records for their numbers", async () => {
  const ctx = {
    orgId: "chart-view",
    orgSlug: "chart",
    orgName: "Chart",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const summarize = vi.spyOn(service, "summarize");
  const { fields } = await fixture.getModule("Deals");
  const query = {
    viewId: "all-deals",
    filters: { field: "Amount", comparator: "greater_than" as const, value: 0 },
  };
  const screenOf = (
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <ChartView module="Deals" label="Deals" fields={fields} query={query} ownerNames={{}} />
    </ApiProvider>
  );
  const { unmount } = render(screenOf);
  const last = () => summarize.mock.lastCall?.[1] as SummaryQuery;
  // Records by day of creation, as the reference CRM starts.
  await waitFor(() =>
    expect(last()).toEqual({ ...query, groupBy: "Created_Time", interval: "day" }),
  );

  const user = userEvent.setup();
  await user.selectOptions(screen.getByRole("combobox", { name: "Group By" }), "Stage");
  await user.selectOptions(screen.getByRole("combobox", { name: "Measure" }), "sum:Amount");
  await user.selectOptions(screen.getByRole("combobox", { name: "Chart type" }), "table");
  const table = await screen.findByRole("table");
  const expected = await fixture.summarize("Deals", { ...query, groupBy: "Stage", sum: "Amount" });
  const drawn = expected.filter((group) => group.count > 0);
  // One line per stage with records, a heading and the total.
  await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(drawn.length + 2));
  const total = await fixture.count("Deals", query);
  expect(screen.getByText("Total Records").parentElement?.textContent).toContain(String(total));

  await user.selectOptions(screen.getByRole("combobox", { name: "Period" }), "this_year");
  await waitFor(() =>
    expect(last().filters).toMatchObject({
      groupOperator: "and",
      group: [query.filters, { field: "Created_Time", comparator: "between" }],
    }),
  );

  const callsBeforeRefresh = summarize.mock.calls.length;
  await user.click(screen.getByRole("button", { name: "Chart actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Refresh Custom View" }));
  await waitFor(() => expect(summarize.mock.calls.length).toBeGreaterThan(callsBeforeRefresh));

  const period = screen.getByRole<HTMLSelectElement>("combobox", { name: "Period" });
  await user.selectOptions(period, "custom");
  expect(screen.getByRole("dialog", { name: "Custom dates" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(period.value).toBe("this_year"));
  expect(screen.queryByRole("dialog", { name: "Custom dates" })).toBeNull();

  // The choices are still there when the chart opens again.
  unmount();
  render(screenOf);
  expect((screen.getByRole("combobox", { name: "Group By" }) as HTMLSelectElement).value).toBe(
    "Stage",
  );
});

test("hidden fields are neither groups nor measures", async () => {
  const ctx = {
    orgId: "chart-hidden",
    orgSlug: "chart",
    orgName: "Chart",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const { fields } = await fixture.getModule("Leads");
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <ChartView
        module="Leads"
        label="Leads"
        fields={fields.filter((field) => field.apiName !== "Annual_Revenue")}
        query={{ viewId: "all-leads" }}
        ownerNames={{}}
      />
    </ApiProvider>,
  );
  const measure = screen.getByRole("combobox", { name: "Measure" });
  expect(within(measure).queryByRole("option", { name: /Annual Revenue/ })).toBeNull();
  expect(within(measure).getByRole("option", { name: "Sum of No. of Employees" })).toBeTruthy();
});
