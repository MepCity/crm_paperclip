import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { buttonsThatFit, SelectionBar } from "./selection-bar";

afterEach(cleanup);

test("renders singular and plural selection counts with the measured trailing period", () => {
  const { rerender } = render(<SelectionBar selectedCount={1} onClear={() => {}} />);
  expect(screen.getByText("1 Record Selected.")).toBeTruthy();

  rerender(<SelectionBar selectedCount={3} onClear={() => {}} />);
  expect(screen.getByText("3 Records Selected.")).toBeTruthy();
});

test("renders nothing when no records are selected", () => {
  render(<SelectionBar selectedCount={0} onClear={() => {}} />);
  expect(screen.queryByText(/Record.*Selected/)).toBeNull();
});

test("Clear and the record-action buttons call their handlers", async () => {
  const user = userEvent.setup();
  const onClear = vi.fn();
  const onSendEmail = vi.fn();
  const onAdd = vi.fn();
  const onOpen = vi.fn();
  const onMassUpdate = vi.fn();
  render(
    <SelectionBar
      selectedCount={2}
      onClear={onClear}
      onSendEmail={onSendEmail}
      tags={{ onAdd, onOpen }}
      onMassUpdate={onMassUpdate}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Clear" }));
  expect(onClear).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Send Email" }));
  expect(onSendEmail).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Tags" }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Add Tags",
    "Remove Tags",
  ]);
  // No ticked record is known to carry a tag.
  expect(screen.getByRole("menuitem", { name: "Remove Tags" }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  await user.click(screen.getByRole("menuitem", { name: "Add Tags" }));
  expect(onAdd).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Mass Update" }));
  expect(onMassUpdate).toHaveBeenCalledTimes(1);
});

test("omits the Actions trigger when the action list is empty", () => {
  render(<SelectionBar selectedCount={1} onClear={() => {}} />);
  expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
});

test("Actions opens the measured operations in screen order", async () => {
  const user = userEvent.setup();
  const onAction = vi.fn();
  const actions = [
    { id: "run-macro", label: "Run Macro", onAction },
    { id: "create-task", label: "Create Task", onAction },
    { id: "change-owner", label: "Change Owner", onAction },
    { id: "cadences", label: "Cadences", onAction },
    { id: "add-to-campaigns", label: "Add to Campaigns", onAction },
    { id: "print-mailing-labels", label: "Print Mailing Labels", onAction },
    { id: "print-using-canvas", label: "Print Using Canvas", onAction },
    { id: "mail-merge", label: "Mail Merge", onAction },
    { id: "mass-convert", label: "Mass Convert", onAction },
    { id: "delete", label: "Delete", onAction },
    { id: "export-selected", label: "Export Selected Records", onAction },
  ];
  render(<SelectionBar selectedCount={1} onClear={() => {}} actions={actions} />);

  await user.click(screen.getByRole("button", { name: "Actions" }));
  const items = screen.getAllByRole("menuitem").map((item) => item.textContent?.trim());
  expect(items).toEqual(actions.map((action) => action.label));

  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  expect(onAction).toHaveBeenCalledTimes(1);
});

test("buttons without a handler are left out or marked, never silently inert", () => {
  render(<SelectionBar selectedCount={1} onClear={() => {}} />);
  expect(screen.queryByRole("button", { name: "Tags" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Mass Update" })).toBeNull();
  expect(screen.getByRole("button", { name: "Send Email" }).getAttribute("aria-disabled")).toBe(
    "true",
  );
});

test("an unavailable action is disabled and names the reason", async () => {
  const user = userEvent.setup();
  const onAction = vi.fn();
  render(
    <SelectionBar
      selectedCount={1}
      onClear={() => {}}
      actions={[{ id: "m", label: "Run Macro", unavailableReason: "Not available yet", onAction }]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const row = screen.getByRole("menuitem", { name: "Run Macro" });
  expect(row.getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByTitle("Not available yet")).toBeTruthy();
  await user.click(row);
  expect(onAction).not.toHaveBeenCalled();
});

test("decides how many buttons the row holds beside the menu", () => {
  const widths = [100, 80, 120];
  const room = { gap: 8, menu: 45, hasMenu: true };
  expect(buttonsThatFit(widths, 369, room)).toBe(3);
  expect(buttonsThatFit(widths, 368, room)).toBe(2);
  expect(buttonsThatFit(widths, 200, room)).toBe(1);
  expect(buttonsThatFit(widths, 100, room)).toBe(0);
  expect(buttonsThatFit(widths, 316, { ...room, hasMenu: false })).toBe(3);
  // Nothing is laid out yet: the row is not judged.
  expect(buttonsThatFit(widths, 0, room)).toBe(3);
});

test("buttons are as wide as their text and those without room move into the menu", async () => {
  const user = userEvent.setup();
  const onMassUpdate = vi.fn();
  const onRemove = vi.fn();
  const width = (name: "clientWidth" | "offsetWidth", value: number) =>
    vi.spyOn(HTMLElement.prototype, name, "get").mockReturnValue(value);
  width("clientWidth", 150);
  width("offsetWidth", 100);
  render(
    <SelectionBar
      selectedCount={1}
      onClear={() => {}}
      onSendEmail={() => {}}
      tags={{ onAdd: () => {}, onRemove }}
      onMassUpdate={onMassUpdate}
      actions={[{ id: "delete", label: "Delete", onAction: () => {} }]}
    />,
  );
  for (const button of screen.getAllByRole("button")) {
    expect(button.className).not.toMatch(/(^| )w-\(--size-list-(mass|selection-(send|tags|clear))/);
  }
  const moved = screen.getByText("Mass Update").closest("button");
  expect(moved?.className).toContain("invisible");
  await user.click(screen.getByRole("button", { name: "Actions" }));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Add Tags",
    "Remove Tags",
    "Mass Update",
    "Delete",
  ]);
  await user.click(screen.getByRole("menuitem", { name: "Remove Tags" }));
  expect(onRemove).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Mass Update" }));
  expect(onMassUpdate).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});

test("an action with a submenu opens it instead of acting", async () => {
  const user = userEvent.setup();
  const onEnroll = vi.fn();
  render(
    <SelectionBar
      selectedCount={1}
      onClear={() => {}}
      actions={[
        {
          id: "cadences",
          label: "Cadences",
          onAction: () => {},
          submenu: [{ id: "enroll", label: "Enroll", onAction: onEnroll }],
        },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.keyboard("{ArrowDown}{ArrowRight}");
  await user.click(await screen.findByRole("menuitem", { name: "Enroll" }));
  expect(onEnroll).toHaveBeenCalledTimes(1);
});
