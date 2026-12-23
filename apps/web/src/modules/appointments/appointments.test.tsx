import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { ServiceRetireDialog, ServiceUnavailableDialog } from "../services/service-dialogs";
import { AppointmentDialog, appointmentActions } from "./appointment-dialogs";
import { AppointmentInformationDialog } from "./appointment-information-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

// A Wednesday, 10:00 in Istanbul.
const NOW = new Date("2027-01-13T07:00:00.000Z");
let org = 0;
function fixture() {
  return createFixtureRecordService(
    {
      orgId: `appointment-windows-${org}`,
      orgSlug: "example",
      orgName: "Example",
      userId: "ada",
      role: "admin",
    },
    { system: true, now: () => NOW, listMemberIds: async () => ["ada", "can"] },
  );
}
beforeEach(() => {
  org += 1;
});
afterEach(cleanup);

async function setUp() {
  const records = fixture();
  const service = await records.create("Services__s", {
    Service_Name: "Consulting",
    Duration: 60,
    Members: ["ada", "can"],
    Price: 500,
  });
  const contact = await records.create("Contacts", { Last_Name: "Client" });
  const book = (start: string, extra = {}) =>
    records.create("Appointments__s", {
      Appointment_Name: "Visit",
      Appointment_For: { module: "Contacts", id: contact.id },
      Service_Name: { module: "Services__s", id: service.id },
      Appointment_Start_Time: start,
      ...extra,
    });
  const show = (node: React.ReactNode) =>
    render(
      <ApiProvider
        orgSlug="example"
        service={createClientRecordService(records, {
          listUsers: async () => [
            { id: "ada", userId: "ada", name: "Ada", email: "ada@example.com" },
            { id: "can", userId: "can", name: "Can", email: "can@example.com" },
          ],
        })}
      >
        {node}
      </ApiProvider>,
    );
  return { records, service, contact, book, show };
}

test("books a free time of the service and shows the refusal of a taken one", async () => {
  const { records, service, contact, book, show } = await setUp();
  await book("2027-01-15T07:00:00.000Z", { Owner: "ada" });
  const onCreated = vi.fn();
  const onClose = vi.fn();
  show(
    <AppointmentInformationDialog
      orgSlug="example"
      currentUserId="ada"
      onClose={onClose}
      onCreated={onCreated}
      initialValues={{
        Appointment_For: { module: "Contacts", id: contact.id, name: "Client" },
        Service_Name: { module: "Services__s", id: service.id, name: "Consulting" },
        Appointment_Start_Time: "2027-01-15T07:00:00.000Z",
        Owner: "ada",
      }}
    />,
  );
  const user = userEvent.setup();
  await user.type(await screen.findByRole("textbox", { name: /Appointment Name/ }), "Second");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/already has an appointment at that time/)).toBeTruthy();
  expect(onCreated).not.toHaveBeenCalled();

  // Ten o'clock is gone for this member, two is free.
  const times = await screen.findByRole("group", { name: /Available times/ });
  expect(within(times).queryByRole("button", { name: /^10:00/ })).toBeNull();
  await user.click(within(times).getByRole("button", { name: /^2:00/ }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onCreated).toHaveBeenCalled());
  const saved = await records.get("Appointments__s", onCreated.mock.calls[0]?.[0]);
  expect(saved.fields).toMatchObject({
    Appointment_Name: "Second",
    Appointment_Start_Time: "2027-01-15T11:00:00.000Z",
    Appointment_End_Time: "2027-01-15T12:00:00.000Z",
    Owner: "ada",
  });
  expect(onClose).toHaveBeenCalled();
});

test("asks why an appointment moves, and keeps the answer", async () => {
  const { records, book, show } = await setUp();
  const record = await book("2027-01-15T07:00:00.000Z");
  const onClose = vi.fn();
  show(
    <AppointmentDialog
      record={record}
      action="reschedule"
      start="2027-01-15T11:00:00.000Z"
      onClose={onClose}
    />,
  );
  const submit = await screen.findByRole("button", { name: "Reschedule" });
  fireEvent.click(submit);
  expect(await screen.findAllByText("This field is required.")).toHaveLength(2);
  expect(screen.getByText(/No e-mail is sent/)).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "By Customer" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Later" } });
  fireEvent.click(submit);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect((await records.get("Appointments__s", record.id)).fields).toMatchObject({
    Appointment_Start_Time: "2027-01-15T11:00:00.000Z",
    Rescheduled_Count: 1,
    Reschedule_Reason: "By Customer",
  });
});

test("offers only what the state of the appointment allows", () => {
  const actions = (Status: string, Rescheduled_Count = 0) =>
    appointmentActions({ fields: { Status, Rescheduled_Count } });
  expect(actions("Scheduled")).toEqual(["complete", "reschedule", "cancel"]);
  expect(actions("Overdue", 10)).toEqual(["complete", "cancel"]);
  expect(actions("Completed")).toEqual([]);
  expect(actions("Cancelled")).toEqual([]);
});

test("closes a service until a chosen day and retires it with its appointments", async () => {
  const { records, service, book, show } = await setUp();
  // Far enough ahead of the day the window itself takes from the clock.
  const appointment = await book("2035-01-15T07:00:00.000Z");
  const closed = vi.fn();
  show(<ServiceUnavailableDialog record={service} onClose={closed} />);
  fireEvent.click(await screen.findByRole("radio", { name: "A specific date" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Last Unavailable Day" }), {
    target: { value: "31.12.2030" },
  });
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Mark as Unavailable" }).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Mark as Unavailable" }));
  await waitFor(() => expect(closed).toHaveBeenCalled());
  // The end of that day in the organization's zone.
  expect((await records.get("Services__s", service.id)).fields.Unavailable_Till).toBe(
    "2030-12-31T21:00:00.000Z",
  );
  cleanup();

  const retired = vi.fn();
  show(<ServiceRetireDialog record={service} onClose={retired} />);
  fireEvent.click(await screen.findByRole("radio", { name: "Cancel them" }));
  fireEvent.click(screen.getByRole("radio", { name: "By Team" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Closed" } });
  fireEvent.click(screen.getByRole("button", { name: "Mark as Not in Use" }));
  await waitFor(() => expect(retired).toHaveBeenCalled());
  expect((await records.get("Appointments__s", appointment.id)).fields).toMatchObject({
    Status: "Cancelled",
    Cancellation_Note: "Closed",
  });
});
