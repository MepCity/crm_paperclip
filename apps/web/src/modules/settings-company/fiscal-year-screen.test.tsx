import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { FiscalYearForm, FiscalYearSummary } from "./fiscal-year-screen";

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const CALENDAR = { kind: "standard", startMonth: 1, yearName: "start" } as const;
const nothing = async () => ({ ...success, deletes: 0 });
const success = { status: "success" as const };

it("shows the fiscal year in use and its calendar", async () => {
  const user = userEvent.setup();
  render(
    <FiscalYearSummary
      orgSlug="demo"
      settings={{ kind: "standard", startMonth: 4, yearName: "end" }}
      updatedBy="Deniz"
      updatedAt="2026-06-15T09:00:00.000Z"
    />,
  );
  expect(screen.getByText("April")).toBeTruthy();
  expect(screen.getByText(/^Deniz, /)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Preview in Calendar" }));
  const rows = within(screen.getByRole("dialog")).getAllByRole("row");
  // A heading, four quarters and twelve months.
  expect(rows).toHaveLength(17);
  expect(rows[1]?.textContent).toMatch(/^Q1 20\d\d/);
  expect(rows[2]?.textContent).toMatch(/^April 20\d\d/);
});

it("saves a standard year and names the year by its end", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn(async () => success);
  render(
    <FiscalYearForm
      orgSlug="demo"
      settings={CALENDAR}
      today="2026-06-15"
      onPreview={nothing}
      onSave={onSave}
    />,
  );
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  // A year from January to December has one name only.
  expect(screen.queryByRole("radio", { name: "Ending Year" })).toBeNull();
  await user.selectOptions(screen.getByRole("combobox", { name: "Start month" }), "April");
  await user.click(screen.getByRole("radio", { name: "Ending Year" }));
  expect(screen.getByText(/is shown as Q1 2027/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledWith({ kind: "standard", startMonth: 4, yearName: "end" }, 0);
  await waitFor(() => expect(push).toHaveBeenCalledWith("/crm/demo/settings/fiscal-year"));
});

it("builds a custom year with a surplus week and shows why it was refused", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn(async () => ({
    status: "error" as const,
    message: "Check the highlighted fields.",
    fieldErrors: { surplusWeeks: ["Choose a period that has not ended yet."] },
  }));
  render(
    <FiscalYearForm
      orgSlug="demo"
      settings={CALENDAR}
      today="2026-06-15"
      onPreview={nothing}
      onSave={onSave}
    />,
  );
  await user.click(screen.getByRole("radio", { name: "Custom Fiscal Year" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Format" }), "3-3-3-4");
  await user.click(screen.getByRole("radio", { name: "Number by Quarter" }));
  await user.click(screen.getByRole("button", { name: "Add Surplus Week" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Period with the extra week" }),
    "Q4 P4 2026",
  );
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(onSave.mock.calls[0]).toEqual([
    {
      kind: "custom",
      format: "3-3-3-4",
      startMonth: 1,
      startDay: 1,
      yearName: "start",
      periodNumbers: "quarter",
      surplusWeeks: [{ year: 2026, period: 13 }],
    },
    0,
  ]);
  expect(await screen.findByText("Choose a period that has not ended yet.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Remove surplus week of Q4 P4 2026" }));
  expect(screen.queryByRole("button", { name: /^Remove surplus week/ })).toBeNull();
});

it("asks before it deletes the forecasts of another calendar", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn(async () => success);
  render(
    <FiscalYearForm
      orgSlug="demo"
      settings={CALENDAR}
      today="2026-06-15"
      onPreview={async () => ({ ...success, deletes: 3 })}
      onSave={onSave}
    />,
  );
  await user.selectOptions(screen.getByRole("combobox", { name: "Start month" }), "April");
  await user.click(screen.getByRole("button", { name: "Save" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("3 forecasts");
  expect(onSave).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Save and Delete" }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.anything(), 3));
});
