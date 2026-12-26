import type { BookingPublicForm, BookingRequest } from "@crm/core/calendar-booking/model";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PublicBooking } from "./public-booking";

const form: BookingPublicForm = {
  name: "<b>Consultation</b>",
  description: "Choose a visit",
  kind: "meeting",
  team: true,
  duration: 30,
  location: false,
  labels: { name: "", email: "", phone: "", location: "" },
  hosts: [{ key: "host", name: "Host One" }],
  fields: [],
};
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("shows team host choice and recovers when the selected time has just been booked", async () => {
  const day = new Date();
  day.setHours(12, 0, 0, 0);
  const slot = day.toISOString();
  let available = true;
  const requests: BookingRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body)) as BookingRequest;
      requests.push(request);
      if (request.action === "view") return Response.json({ form, renderToken: "render" });
      if (request.action === "slots") return Response.json(available ? [slot] : []);
      available = false;
      return Response.json({ error: "slot" }, { status: 409 });
    }),
  );
  const user = userEvent.setup();
  const view = render(<PublicBooking publicKey="form-key" language="en" />);
  expect(await screen.findByRole("heading", { name: form.name })).toBeTruthy();
  expect(view.container.querySelector("h1 b")).toBeNull();
  await user.selectOptions(screen.getByLabelText("Host Information"), "host");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  const date = await waitFor(() => {
    const bookable = view.container.querySelector<HTMLElement>(
      '[role="button"][data-rac]:not([data-disabled]):not([data-unavailable]):not([data-outside-month])',
    );
    if (!bookable) throw new Error("Expected an available date");
    return bookable;
  });
  await user.click(date);
  await user.click(await screen.findByRole("radio"));
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Visitor");
  await user.type(screen.getByRole("textbox", { name: "Email" }), "visitor@example.test");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.click(screen.getByRole("button", { name: "Confirm Booking" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "This time is no longer available",
  );
  await waitFor(() => expect(requests.filter(({ action }) => action === "slots")).toHaveLength(2));
  expect(screen.queryByRole("radio")).toBeNull();
});

it("presents a neutral unavailable view in Turkish", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ error: "unavailable" }, { status: 404 })),
  );
  render(<PublicBooking publicKey="form-key" language="tr" />);
  expect(await screen.findByText("Bu rezervasyon formu kullanılamıyor.")).toBeTruthy();
});
