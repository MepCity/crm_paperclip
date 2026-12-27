import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PermissionsProvider } from "@/lib/access";
import { render } from "@/test/render";
import { DealCardActions } from "./deal-card-actions";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
afterEach(() => {
  cleanup();
  navigation.push.mockClear();
});

const deal = { id: "d1", fields: { Deal_Name: "Chanay" } };

it("opens the task form and the add-activity menu for the card's deal", async () => {
  const user = userEvent.setup();
  render(<DealCardActions orgSlug="acme" deal={deal} overdue />);

  await user.click(screen.getByRole("button", { name: "New task for Chanay" }));
  expect(navigation.push).toHaveBeenLastCalledWith(expect.stringContaining("Tasks"));

  await user.click(screen.getByRole("button", { name: "Add activity for Chanay" }));
  await user.click(screen.getByRole("menuitem", { name: "Call" }));
  expect(navigation.push).toHaveBeenLastCalledWith(expect.stringContaining("Calls"));
});

it("offers nothing to a member who may not create activities", () => {
  render(
    <PermissionsProvider
      permissions={
        {
          modules: {
            Tasks: { create: false },
            Meetings: { create: false },
            Calls: { create: false },
          },
        } as never
      }
    >
      <DealCardActions orgSlug="acme" deal={deal} overdue />
    </PermissionsProvider>,
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("img", { name: "Open overdue activity" })).toBeTruthy();
});

it("shows only the add menu when the record has no overdue open activity", () => {
  render(<DealCardActions orgSlug="acme" deal={deal} overdue={false} />);
  expect(screen.queryByRole("button", { name: /New task/ })).toBeNull();
  expect(screen.queryByRole("img", { name: "Open overdue activity" })).toBeNull();
  expect(screen.getByRole("button", { name: /Add activity/ })).toBeTruthy();
});
