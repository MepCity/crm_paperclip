import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { BusinessHoursScreen } from "./business-hours-screen";
import { HolidaysScreen } from "./holidays-screen";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const success = { status: "success" as const };

it("suggests hours until they are saved and refuses a week without working days", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn(async () => success);
  render(<BusinessHoursScreen orgSlug="demo" hours={null} onSave={onSave} />);
  expect(screen.getByText(/not set yet/)).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Holidays" }).getAttribute("href")).toBe(
    "/crm/demo/settings/holidays",
  );
  for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri"])
    await user.click(screen.getByRole("checkbox", { name: day }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert").textContent).toMatch(/at least one working day/);
  expect(onSave).not.toHaveBeenCalled();
  await user.click(screen.getByRole("checkbox", { name: "Sat" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Week starts on" }), "6");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledWith({
    weekStartsOn: 6,
    workDays: [6],
    workStart: "09:00",
    workEnd: "17:00",
  });
  expect((await screen.findByRole("status")).textContent).toBe("Business hours saved.");
});

it("adds and deletes holidays and shows why one was refused", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => ({
    status: "error" as const,
    message: "Check the highlighted fields.",
    fieldErrors: { date: ["This day is already a holiday."] },
  }));
  const remove = vi.fn(async () => success);
  render(
    <HolidaysScreen
      orgSlug="demo"
      holidays={[{ id: "h1", date: "2027-01-01", name: "New Year" }]}
      actions={{ save, remove }}
    />,
  );
  expect(screen.getByText("Friday")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Add holiday" }));
  await user.type(screen.getByRole("textbox", { name: "Holiday" }), "Again");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledWith({ date: "", name: "Again" });
  expect(await screen.findByText("This day is already a holiday.")).toBeTruthy();
  // The typed name is not saved, so Cancel asks first.
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Yes, Leave Page" }));
  await user.click(await screen.findByRole("button", { name: "Delete New Year" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith("h1"));
});
