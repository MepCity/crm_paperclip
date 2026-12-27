import { addDays, zonedDay } from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { QuotesOverview } from "./quotes-overview";

beforeEach(() => {
  resetPreferenceStoreForTests();
  localStorage.clear();
});
afterEach(cleanup);

const title = "Quotes - Overview";
async function show(without: string[] = [], timeZone = DEFAULT_FORMAT.timeZone) {
  const records = createFixtureRecordService({
    orgId: crypto.randomUUID(),
    orgSlug: "org",
    orgName: "Org",
    userId: "me",
    role: "admin",
  });
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const count = vi.spyOn(service, "count");
  const summarize = vi.spyOn(service, "summarize");
  const fields: readonly FieldDefinition[] = (await records.getModule("Quotes")).fields.filter(
    ({ apiName }) => !without.includes(apiName),
  );
  render(
    <ApiProvider orgSlug="org" service={service}>
      <PreferenceProvider orgSlug="org" userId="me">
        <FormatProvider format={{ ...DEFAULT_FORMAT, timeZone }}>
          <QuotesOverview fields={fields} allView="All Quotes" />
        </FormatProvider>
      </PreferenceProvider>
    </ApiProvider>,
  );
  return { records, count, summarize };
}

it("reads nothing while folded and shows four figures when opened", async () => {
  const user = userEvent.setup();
  const { records, count, summarize } = await show();
  const strip = screen.getByRole("button", { name: new RegExp(title) });
  expect(strip.textContent).toContain("Show");
  expect(strip.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 4.5 8");
  expect(within(strip).getByText("Show").className).toContain("text-primary");
  expect([count.mock.calls.length, summarize.mock.calls.length]).toEqual([0, 0]);
  await user.click(strip);
  const panel = within(await screen.findByRole("region", { name: title }));
  await waitFor(() => expect(count).toHaveBeenCalledTimes(3));
  expect(summarize).toHaveBeenCalledTimes(1);
  // The seeded quotes were all changed just now.
  const total = await records.count("Quotes", { viewId: "all-quotes" });
  const modified = within(panel.getByRole("region", { name: "Recently modified Quotes" }));
  expect(await modified.findByText(String(total))).toBeTruthy();
  expect(modified.getByText("Quotes modified in the last 5 Days")).toBeTruthy();
  const stalled = within(panel.getByRole("region", { name: "Stalled Quotes" }));
  expect(await stalled.findByText("No data available")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("region", { name: title })).toBeNull();
});

it("counts the quotes that end within the chosen days and leaves closed ones out", async () => {
  const user = userEvent.setup();
  const { records, count } = await show();
  const { records: quotes } = await records.list("Quotes", {
    viewId: "all-quotes",
    page: 1,
    perPage: 100,
    fields: ["Valid_Till", "Quote_Stage"],
  });
  const day = (offset: number) => addDays(zonedDay(Date.now(), DEFAULT_FORMAT.timeZone), offset);
  const expected = (days: number) =>
    quotes.filter(
      ({ fields }) =>
        !String(fields.Quote_Stage).startsWith("Closed") &&
        String(fields.Valid_Till) >= day(0) &&
        String(fields.Valid_Till) <= day(days),
    ).length;
  await user.click(screen.getByRole("button", { name: new RegExp(title) }));
  const card = within(await screen.findByRole("region", { name: "Quotes closing soon" }));
  expect(expected(5)).toBeGreaterThan(0);
  expect(expected(9)).toBeGreaterThan(expected(5));
  expect(await card.findByText(String(expected(5)))).toBeTruthy();
  const settings = () => card.getByRole("button", { name: "Settings of Quotes closing soon" });
  await user.click(settings());
  const form = within(await screen.findByRole("dialog"));
  const days = form.getByRole("spinbutton", { name: /Quotes closing in/ });
  await user.clear(days);
  expect(form.getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
  await user.type(days, "9");
  await user.click(form.getByRole("button", { name: "Done" }));
  expect(await card.findByText(String(expected(9)))).toBeTruthy();
  expect(card.getByText("Quotes closing in 9 Days")).toBeTruthy();
  const before = count.mock.calls.length;
  await user.click(card.getByRole("button", { name: "Refresh Quotes closing soon" }));
  await waitFor(() => expect(count).toHaveBeenCalledTimes(before + 1));
});

it.each([
  ["Europe/Istanbul", "2026-11-10T21:30:00Z", "2026-11-11"],
  ["America/Los_Angeles", "2026-11-10T23:30:00Z", "2026-11-10"],
  ["America/Los_Angeles", "2026-11-11T03:30:00Z", "2026-11-10"],
])("counts from today by the clock of the person: %s at %s", async (timeZone, now, today) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  try {
    const { count } = await show([], timeZone);
    await userEvent.setup().click(screen.getByRole("button", { name: new RegExp(title) }));
    await waitFor(() => expect(count).toHaveBeenCalledTimes(3));
    expect(JSON.stringify(count.mock.calls)).toContain(`["${today}","${addDays(today, 5)}"]`);
  } finally {
    vi.useRealTimers();
  }
});

it("groups the quotes by the chosen field", async () => {
  const user = userEvent.setup();
  const { summarize } = await show();
  await user.click(screen.getByRole("button", { name: new RegExp(title) }));
  const card = within(await screen.findByRole("region", { name: "Quotes by Quote Stage" }));
  await user.click(card.getByRole("button", { name: /^Settings of/ }));
  const list = within(await screen.findByRole("dialog"));
  expect(list.getByRole("button", { pressed: true }).textContent).toBe("Quote Stage");
  await user.type(list.getByRole("searchbox"), "carr");
  await user.click(list.getByRole("button", { name: "Carrier" }));
  expect(await screen.findByRole("region", { name: "Quotes by Carrier" })).toBeTruthy();
  expect(summarize).toHaveBeenLastCalledWith(
    "Quotes",
    expect.objectContaining({ groupBy: "Carrier" }),
  );
});

it("asks nothing about a field the person may not see", async () => {
  const user = userEvent.setup();
  const { count } = await show(["Valid_Till"]);
  await user.click(screen.getByRole("button", { name: new RegExp(title) }));
  const card = within(await screen.findByRole("region", { name: "Quotes closing soon" }));
  expect(await card.findByText("No data available")).toBeTruthy();
  await waitFor(() => expect(count).toHaveBeenCalledTimes(2));
});
