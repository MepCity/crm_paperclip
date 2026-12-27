import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ListToolbar, type ListToolbarProps } from "./list-toolbar";
import { ViewTabStrip } from "./view-tab-strip";

const base: ListToolbarProps = {
  filterOpen: false,
  onFilterChange: () => {},
  onRefresh: () => {},
  fields: [],
  sort: null,
  onSortApply: () => {},
  create: { label: "Create Lead" },
};
afterEach(cleanup);

test("Filter toggles via props and reports aria-pressed, refresh delegates", async () => {
  const user = userEvent.setup();
  const refresh = vi.fn();
  const changed = vi.fn();
  function Example() {
    const [open, setOpen] = useState(false);
    return (
      <ListToolbar
        {...base}
        filterOpen={open}
        onFilterChange={(next) => {
          changed(next);
          setOpen(next);
        }}
        onRefresh={refresh}
      />
    );
  }
  render(<Example />);
  const filter = screen.getByRole("button", { name: "Filter" });
  expect(filter.getAttribute("aria-pressed")).toBe("false");
  await user.click(filter);
  expect(filter.getAttribute("aria-pressed")).toBe("true");
  await user.click(filter);
  expect(changed.mock.calls).toEqual([[true], [false]]);
  await user.click(screen.getByRole("button", { name: "Refresh Custom View" }));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "List presentation" }).getAttribute("aria-pressed"),
  ).toBe("true");
});

test("No items omits More and Actions; the selected view has no extra controls", () => {
  render(
    <>
      <ViewTabStrip viewName="All Leads" />
      <ListToolbar {...base} />
    </>,
  );
  expect(screen.getByText("All Leads")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  expect(screen.queryByRole("tab")).toBeNull();
});

test("Actions opens, invokes the enabled menu item and closes with the keyboard", async () => {
  const user = userEvent.setup();
  const action = vi.fn();
  render(
    <ListToolbar
      {...base}
      actions={[
        { id: "disabled", label: "Unavailable", isDisabled: true, onAction: vi.fn() },
        { id: "example", label: "Example action", onAction: action },
      ]}
    />,
  );
  const trigger = screen.getByRole("button", { name: "Actions" });
  trigger.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Unavailable" }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  await user.keyboard("{Enter}");
  expect(action).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.keyboard("{Enter}");
  expect(screen.getByRole("menu")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
});

test("every toolbar icon svg has fill='none' and a stroke", () => {
  const { container } = render(<ListToolbar {...base} />);
  const svgs = container.querySelectorAll("svg");
  expect(svgs.length).toBeGreaterThanOrEqual(9);
  for (const svg of svgs) {
    expect(svg.getAttribute("fill")).toBe("none");
    expect(svg.getAttribute("stroke")).toBe("currentColor");
  }
});

test("refresh button is not drawn without onRefresh", () => {
  render(<ListToolbar {...base} onRefresh={undefined} />);
  expect(screen.queryByRole("button", { name: "Refresh Custom View" })).toBeNull();
});

test("Print View opens on hover, delegates child callbacks and returns focus with arrows/Escape", async () => {
  const user = userEvent.setup();
  const parent = vi.fn();
  const print = vi.fn();
  render(
    <ListToolbar
      {...base}
      actions={[
        {
          id: "print",
          label: "Print View",
          onAction: parent,
          submenu: [
            { id: "default", label: "Print Default view", onAction: print },
            { id: "canvas", label: "Print Using Canvas", laterModule: "M6", accent: true },
          ],
        },
      ]}
    />,
  );
  const trigger = screen.getByRole("button", { name: "Actions" });
  await user.click(trigger);
  const row = screen.getByRole("menuitem", { name: "Print View" });
  await user.hover(row);
  const defaultItem = await screen.findByRole("menuitem", { name: "Print Default view" });
  await user.hover(defaultItem);
  await user.click(defaultItem);
  expect(print).toHaveBeenCalledTimes(1);
  expect(parent).not.toHaveBeenCalled();
  await user.click(trigger);
  await user.keyboard("{ArrowDown}{ArrowRight}");
  await screen.findByRole("menuitem", { name: "Print Default view" });
  await user.keyboard("{ArrowLeft}");
  expect(screen.queryByRole("menuitem", { name: "Print Default view" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Print View" }));
  await user.keyboard("{ArrowRight}");
  await screen.findByRole("menuitem", { name: "Print Default view" });
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menuitem", { name: "Print Default view" })).toBeNull();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

test("Actions menu honours actionsMenuWidth and draws a separator before flagged items", async () => {
  const user = userEvent.setup();
  render(
    <ListToolbar
      {...base}
      actionsMenuWidth={143}
      actions={[
        { id: "a", label: "First", onAction: vi.fn() },
        { id: "b", label: "Print View", separatorBefore: true, onAction: vi.fn() },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Actions" }));
  expect((screen.getByRole("menu").closest("[style*=width]") as HTMLElement).style.width).toBe(
    "143px",
  );
  expect(screen.getByRole("menuitem", { name: "First" }).className).not.toContain("border-t");
  expect(screen.getByRole("menuitem", { name: "Print View" }).className).toContain("border-t");
});

test("draws a white toolbar with a divider between Sort and view icons and darker ellipsis dots", () => {
  const { container } = render(
    <ListToolbar {...base} actions={[{ id: "a", label: "First", onAction: vi.fn() }]} />,
  );
  const toolbar = container.querySelector("[data-list-toolbar]");
  expect(toolbar?.className).toContain("bg-surface");
  const divider = container.querySelector("[data-part=toolbar-divider]");
  expect(divider).toBeTruthy();
  const sort = screen.getByRole("button", { name: "Sort" });
  const switcher = container.querySelector("[data-view-type-switcher]");
  expect(
    Boolean(
      divider &&
        switcher &&
        sort.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING &&
        divider.compareDocumentPosition(switcher) & Node.DOCUMENT_POSITION_FOLLOWING,
    ),
  ).toBe(true);
  const ellipsisIcon = screen.getByRole("button", { name: "Actions" }).querySelector("svg");
  expect(ellipsisIcon?.getAttribute("class")).toContain("text-text-strong");
});

test("Actions menu uses 32px measured rows inside the shared menu popover and reports toolbar usage", async () => {
  const user = userEvent.setup();
  const onToolbarUse = vi.fn();
  render(
    <ListToolbar
      {...base}
      onToolbarUse={onToolbarUse}
      actions={[{ id: "a", label: "First", onAction: vi.fn() }]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Actions" }));
  expect(onToolbarUse).toHaveBeenCalledTimes(1);
  const popover = screen.getByRole("menu").closest('[data-trigger="MenuTrigger"]');
  expect(popover?.className).toContain("w-(--size-popover-actions-width)");
  expect(popover?.className).toContain("crm-menu-popover");
  const item = screen.getByRole("menuitem", { name: "First" });
  expect(item.className).toContain("min-h-(--size-list-menu-row-height)");
  expect(item.className).toContain("rounded-md");
  expect(item.className).toContain("data-hovered:bg-surface-hover");
});
