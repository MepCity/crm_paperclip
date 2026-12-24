import type { RejectReasonList } from "@crm/core/approvals/reasons";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { ReasonSettings } from "./reason-settings";

const { store, refresh } = vi.hoisted(() => ({ store: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("./reason-actions", () => ({ storeRejectReasons: store }));

const list: RejectReasonList = {
  revision: 4,
  reasons: [
    { id: "invalid_entry", name: null, active: true },
    { id: "a", name: "No stamp", active: true },
  ],
};
beforeEach(() => store.mockReset().mockResolvedValue(null));
afterEach(cleanup);

it("adds, renames, orders and closes reasons in one go", async () => {
  const user = userEvent.setup();
  render(<ReasonSettings orgSlug="acme" list={list} />);
  const stamp = screen.getByRole("textbox", { name: "Name of reason 2" });
  await user.clear(stamp);
  await user.type(stamp, "Stamp missing");
  await user.click(screen.getByRole("switch", { name: "Stamp missing is open" }));
  await user.click(screen.getByRole("button", { name: "Move Stamp missing up" }));
  await user.click(screen.getByRole("button", { name: "Add reason" }));
  await user.type(screen.getByRole("textbox", { name: "Name of reason 3" }), "Too late");
  await user.click(screen.getByRole("button", { name: "Save" }));
  // The ready reason was not touched and keeps following the language.
  expect(store).toHaveBeenCalledWith("acme", {
    revision: 4,
    reasons: [
      { id: "a", name: "Stamp missing", active: false },
      { id: "invalid_entry", name: null, active: true },
      { id: null, name: "Too late", active: true },
    ],
  });
  expect((await screen.findByRole("status")).textContent).toBe("The reasons were saved.");
});

it("takes no second reason with the name of a ready one, and shows a refusal", async () => {
  const user = userEvent.setup();
  render(<ReasonSettings orgSlug="acme" list={list} />);
  await user.click(screen.getByRole("button", { name: "Add reason" }));
  const name = screen.getByRole("textbox", { name: "Name of reason 3" });
  await user.type(name, "invalid ENTRY");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert").textContent).toBe("Two reasons have the same name.");
  expect(store).not.toHaveBeenCalled();
  await user.type(name, " 2");
  store.mockResolvedValue("Somebody else changed the reasons.");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Somebody else");
  expect((name as HTMLInputElement).value).toBe("invalid ENTRY 2");
});

it("offers no eleventh open reason", () => {
  const reasons = Array.from({ length: 11 }, (_, index) => ({
    ...{ id: `r${index}`, name: `R${index}`, active: index < 10 },
  }));
  render(<ReasonSettings orgSlug="acme" list={{ revision: 1, reasons }} />);
  expect(screen.getByRole("button", { name: "Add reason" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("switch", { name: "R10 is open" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("10 reasons are open. Close one to add another.")).toBeTruthy();
});
