import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { HierarchyScreen } from "./hierarchy-screen";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const success = { status: "success" as const };
const ROLES = { kind: "roles", unmanaged: "administrators", updatedBy: null, updatedAt: null };
const EFFECT = {
  version: 7,
  changed: [{ userId: "a", name: "Ayşe", before: 3, after: 1, lost: 2 }],
  unmanaged: [{ userId: "c", name: "Cem" }],
  named: 1,
};
function show(over: Partial<ComponentProps<typeof HierarchyScreen>> = {}) {
  const calls = {
    onPreview: vi.fn(async () => ({ ...success, effect: EFFECT })),
    onSave: vi.fn(async () => success),
  };
  render(
    <HierarchyScreen
      orgSlug="demo"
      preference={ROLES as never}
      administrator
      {...calls}
      {...over}
    />,
  );
  return calls;
}

it("shows what a switch does and saves only after it is confirmed", async () => {
  const user = userEvent.setup();
  const { onPreview, onSave } = show();
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toHaveProperty("disabled", true);
  expect(screen.queryByRole("radio", { name: /Everybody in a role above/ })).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Reporting Hierarchy" }));
  await user.click(screen.getByRole("radio", { name: "Everybody in a role above theirs" }));
  await user.click(save);
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("Ayşe: 3 people before, 1 afterwards.");
  expect(dialog.textContent).toContain("Will no longer see the records of 2 people.");
  expect(dialog.textContent).toContain("1 person has no manager:");
  expect(onSave).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Switch" }));
  expect(onPreview).toHaveBeenCalledWith({ kind: "reporting", unmanaged: "superiors" });
  expect(onSave).toHaveBeenCalledWith({ kind: "reporting", unmanaged: "superiors" }, 7);
  await waitFor(() => expect(refresh).toHaveBeenCalled());
});

it("changes nothing when the switch is cancelled, and says why it was refused", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn(async () => ({ status: "error" as const, message: "Look again." }));
  show({ onSave });
  await user.click(screen.getByRole("radio", { name: "Reporting Hierarchy" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(onSave).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(await screen.findByRole("button", { name: "Switch" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Look again.");
  expect(refresh).not.toHaveBeenCalled();
});

it("lets others only read the preference", () => {
  show({ administrator: false });
  expect(screen.getByRole("radio", { name: "Role Hierarchy" })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});
