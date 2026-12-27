import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CalendarBookingScreen } from "./calendar-booking-screen";

vi.mock("./booking-actions", () => ({ saveCalendarBooking: vi.fn() }));

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

afterEach(() => {
  cleanup();
  routerMock.push.mockClear();
});

describe("CalendarBookingScreen", () => {
  it("displays the prerequisite modal on load with warning icon, heading, message and actions", () => {
    render(<CalendarBookingScreen orgSlug="acme" />);

    expect(screen.getByRole("heading", { name: "Business Hours Not Configured" })).toBeTruthy();
    expect(
      screen.getByText("Calendar booking needs your organization's business hours."),
    ).toBeTruthy();

    const configureButton = screen.getByRole("button", {
      name: "Configure Business Hours",
    });
    const cancelButton = screen.getByRole("button", { name: "Cancel" });

    expect(configureButton).toBeTruthy();
    expect(cancelButton).toBeTruthy();
    expect(screen.getByTestId("calendar-booking-content")).toBeTruthy();
  });

  it("closes the modal on Cancel and leaves the empty content area", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();

    render(<CalendarBookingScreen orgSlug="acme" onCancel={onCancel} />);

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    await user.click(cancelButton);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { name: "Business Hours Not Configured" })).toBeNull();
    expect(
      screen.queryByText("Calendar booking needs your organization's business hours."),
    ).toBeNull();
    expect(screen.getByTestId("calendar-booking-content")).toBeTruthy();
  });

  it("navigates to settings home on Configure Business Hours via router", async () => {
    const user = userEvent.setup();

    render(<CalendarBookingScreen orgSlug="acme" />);

    const configureButton = screen.getByRole("button", {
      name: "Configure Business Hours",
    });
    await user.click(configureButton);

    expect(routerMock.push).toHaveBeenCalledWith("/crm/acme/settings/business-hours");
  });

  it("calls custom onConfigure callback when provided", async () => {
    const user = userEvent.setup();
    const onConfigure = vi.fn();

    render(<CalendarBookingScreen orgSlug="acme" onConfigure={onConfigure} />);

    const configureButton = screen.getByRole("button", {
      name: "Configure Business Hours",
    });
    await user.click(configureButton);

    expect(onConfigure).toHaveBeenCalledTimes(1);
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it("shows the booking settings and empty list once business hours are set", () => {
    render(
      <CalendarBookingScreen
        orgSlug="acme"
        hasBusinessHours
        rights={{ team: true, meeting: true, call: true }}
        stats={{ visits: 12, booked: 4, rescheduled: 1, cancelled: 0 }}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("tab", { name: "Appointments" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Meetings" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Calls" })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Search" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create Calendar Booking" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "No records found" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Booking Form Insights" })).toBeTruthy();
    expect(screen.getAllByRole("combobox")).toHaveLength(2);
    const visitsLabel = screen.getByText("Visits");
    expect(visitsLabel.className).toContain("text-[length:var(--size-booking-tile-label-font)]");
    const visitsTile = visitsLabel.parentElement;
    expect(visitsTile?.className).toContain("rounded-(--radius-settings-card)");
    expect(visitsTile?.className).toContain("border-border");
    expect(visitsTile?.className).toContain("bg-surface");
    const visitsValue = visitsTile?.querySelector("dd");
    expect(visitsValue?.textContent).toBe("12");
    expect(visitsValue?.className).toContain("text-[length:var(--size-booking-tile-value-font)]");
    expect(visitsValue?.className).toContain("font-semibold");
  });
});
