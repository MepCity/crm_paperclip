import { defaultBookingConfig } from "@crm/core/calendar-booking/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { BookingEditor } from "./booking-editor";

const actions = vi.hoisted(() => ({
  save: vi.fn(async (..._args: unknown[]) => ({})),
  push: vi.fn(),
}));
vi.mock("./booking-actions", () => ({ saveCalendarBooking: actions.save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: actions.push }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("collects meeting fields and saves team scheduling settings through the editor", async () => {
  const user = userEvent.setup();
  render(
    <BookingEditor
      orgSlug="example"
      initial={defaultBookingConfig("meeting", true)}
      people={[{ id: "host", name: "Host One" }]}
      services={[]}
      fields={[
        {
          apiName: "Description",
          label: "Description",
          required: false,
          dataType: "textarea",
          choices: [],
        },
      ]}
    />,
  );
  expect((screen.getByLabelText("Meeting Duration") as HTMLSelectElement).value).toBe("30");
  expect(screen.getByText("Location *")).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("Meeting Place"), "Online");
  expect(screen.queryByText("Location *")).toBeNull();
  await user.type(screen.getByRole("textbox", { name: "Booking Form Name" }), "Consultation");
  await user.click(screen.getByRole("checkbox", { name: "Host One" }));
  const [addField] = screen.getAllByRole("button", { name: "Add Meeting Fields" });
  if (!addField) throw new Error("Expected a field picker");
  await user.click(addField);
  await user.click(screen.getByRole("menuitem", { name: "Description" }));
  await user.type(
    screen.getByRole("textbox", { name: "Description Label Shown to the Visitor" }),
    "Agenda",
  );
  await user.click(screen.getByRole("checkbox", { name: "Allow the Booker to Reschedule" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(actions.save).toHaveBeenCalledWith(
    "example",
    expect.objectContaining({
      action: "save",
      config: expect.objectContaining({
        name: "Consultation",
        hosts: ["host"],
        place: "Online",
        reschedule: 5760,
        fields: [{ apiName: "Description", label: "Agenda", collect: true, value: "" }],
      }),
    }),
  );
});

it("keeps typed data when the discard dialog is dismissed", async () => {
  const user = userEvent.setup();
  render(
    <BookingEditor
      orgSlug="example"
      initial={defaultBookingConfig("call")}
      people={[]}
      services={[]}
      fields={[]}
    />,
  );
  const name = screen.getByRole("textbox", { name: "Booking Form Name" });
  await user.type(name, "Call back");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  const dialog = screen.getByRole("alertdialog", { name: "Discard Calendar Booking Item" });
  await user.click(within(dialog).getByRole("button", { name: "Back" }));
  expect((name as HTMLInputElement).value).toBe("Call back");
  expect(actions.push).not.toHaveBeenCalled();
});
