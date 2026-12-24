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
const succeeds = async () => success;
const hoursProps = {
  orgSlug: "demo",
  hours: null,
  shifts: [],
  people: [
    { id: "u1", name: "Ada" },
    { id: "u2", name: "Bora" },
  ],
  actions: { save: succeeds, saveShift: succeeds, removeShift: succeeds },
};

it("suggests hours until they are saved and refuses a week without working days", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn(async () => success);
  render(<BusinessHoursScreen {...hoursProps} actions={{ ...hoursProps.actions, save: onSave }} />);
  expect(screen.getByText(/not set yet/)).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Holidays" }).getAttribute("href")).toBe(
    "/crm/demo/settings/holidays",
  );
  await user.click(screen.getByRole("button", { name: "Configure Business Hours" }));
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
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(screen.queryByRole("form")).toBeNull();
});

const HOURS = { weekStartsOn: 1, workDays: [1, 2, 3, 4, 5], workStart: "09:00", workEnd: "18:00" };

it("reads the hours with the closed days and opens them with the pencil", async () => {
  const user = userEvent.setup();
  render(<BusinessHoursScreen {...hoursProps} hours={HOURS} />);
  expect(screen.getByText("Saturday, Sunday")).toBeTruthy();
  expect(screen.getByText("09:00 – 18:00")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Edit business hours" }));
  expect(screen.getByRole("combobox", { name: "Week starts on" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Saturday, Sunday")).toBeTruthy();
});

it("creates a shift from the business hours and offers people without one", async () => {
  const user = userEvent.setup();
  const saveShift = vi.fn(async () => success);
  const early = { ...HOURS, id: "s1", name: "Early", userIds: ["u1"] };
  render(
    <BusinessHoursScreen
      {...hoursProps}
      hours={HOURS}
      shifts={[early]}
      actions={{ ...hoursProps.actions, saveShift }}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Create Shift" }));
  await user.type(screen.getByRole("textbox", { name: "Shift Name" }), "Late");
  await user.click(screen.getByRole("button", { name: /Users/ }));
  expect(screen.queryByRole("option", { name: /Ada/ })).toBeNull();
  await user.click(screen.getByRole("option", { name: /Bora/ }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  const { weekStartsOn: _, ...times } = HOURS;
  expect(saveShift).toHaveBeenCalledWith({ name: "Late", ...times, userIds: ["u2"] });
});

it("adds and deletes holidays and shows why one was refused", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => ({
    status: "error" as const,
    message: "Check the highlighted fields.",
    fieldErrors: { date: ["This day is already a holiday."] },
  }));
  const remove = vi.fn(async () => success);
  const saveList = vi.fn(async () => success);
  render(
    <HolidaysScreen
      orgSlug="demo"
      holidays={[{ id: "h1", date: "2027-01-01", name: "New Year", listId: "l1" }]}
      lists={[
        { id: "l1", name: null },
        { id: "l2", name: "Shops" },
      ]}
      actions={{ save, remove, saveList, removeList: succeeds }}
    />,
  );
  expect(screen.getByText("Friday")).toBeTruthy();
  const list = within(screen.getByRole("region", { name: "Holiday List" }));
  expect(within(screen.getByRole("region", { name: "Shops" })).queryByText("New Year")).toBeNull();
  await user.click(list.getByRole("button", { name: "Add holiday" }));
  await user.type(screen.getByRole("textbox", { name: "Holiday" }), "Again");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledWith({ date: "", name: "Again", listId: "l1" });
  expect(await screen.findByText("This day is already a holiday.")).toBeTruthy();
  // The typed name is not saved, so Cancel asks first.
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Yes, Leave Page" }));
  await user.click(await screen.findByRole("button", { name: "Delete New Year" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith("h1"));
  await user.click(screen.getByRole("button", { name: "Create Holiday List" }));
  await user.type(screen.getByRole("textbox", { name: "List Name" }), "Offices");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveList).toHaveBeenCalledWith({ name: "Offices" });
});
