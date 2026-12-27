import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { createPageTitleSlot, PageTitleSlotContext } from "@/components/shell/page-title";
import { render } from "@/test/render";
import { ViewTabStrip } from "./view-tab-strip";

afterEach(cleanup);

test("selects service views and keeps later customization items inert", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <ViewTabStrip
      viewName="All Contacts"
      views={[
        { id: "all", name: "All Contacts" },
        { id: "mine", name: "My Contacts" },
      ]}
      onViewChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  const later = screen.getByRole("menuitem", { name: "New Custom View" });
  expect(later.getAttribute("data-later-module")).toBe("M11");
  fireEvent.click(later);
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole("menu", { name: "Custom views" })).toBeTruthy();
  await user.click(screen.getByRole("menuitem", { name: "My Contacts" }));
  expect(change).toHaveBeenCalledWith("mine");
});

test("preserves the original strip when a module has no view inventory", () => {
  render(<ViewTabStrip viewName="All Leads" />);
  expect(screen.queryByRole("button", { name: "Custom views" })).toBeNull();
});

test("renders multiple pinned tabs and allows switching between them", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <ViewTabStrip
      viewName="All Accounts"
      pinnedViews={["all", "locked"]}
      views={[
        { id: "all", name: "All Accounts" },
        { id: "locked", name: "All Locked Accounts" },
        { id: "mine", name: "My Accounts" },
      ]}
      onViewChange={change}
    />,
  );
  expect(screen.getByText("All Accounts").hasAttribute("data-view-pill")).toBe(true);
  const lockedBtn = screen.getByRole("button", { name: "All Locked Accounts" });
  expect(lockedBtn).toBeTruthy();
  await user.click(lockedBtn);
  expect(change).toHaveBeenCalledWith("locked");
});

test("the search box filters the views case-insensitively", async () => {
  const user = userEvent.setup();
  const views = [
    { id: "a", name: "Open Tasks" },
    { id: "b", name: "Overdue Tasks" },
  ];
  render(<ViewTabStrip viewName="Open Tasks" views={views} />);
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  const box = screen.getByRole("textbox", { name: "Search views" });
  await user.type(box, "OVER");
  expect(screen.queryByRole("menuitem", { name: "Open Tasks" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Overdue Tasks" })).toBeTruthy();
  await user.clear(box);
  expect(screen.getAllByRole("menuitem", { name: /Tasks$/ })).toHaveLength(2);
});

test("calls onNew when New Custom View is clicked and handler is provided", async () => {
  const user = userEvent.setup();
  const onNewView = vi.fn();
  render(
    <ViewTabStrip
      viewName="All Contacts"
      views={[{ id: "all", name: "All Contacts" }]}
      onNew={onNewView}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  const newItem = screen.getByRole("menuitem", { name: "New Custom View" });
  expect(newItem.getAttribute("data-later-module")).toBeNull();
  await user.click(newItem);
  expect(onNewView).toHaveBeenCalledTimes(1);
});

test("the tab of the open view has its five commands, muted where they are not allowed", async () => {
  const user = userEvent.setup();
  const onEdit = vi.fn();
  const onPin = vi.fn();
  const strip = (tabMenu: ComponentProps<typeof ViewTabStrip>["tabMenu"]) => (
    <ViewTabStrip
      viewName="My Contacts"
      views={[
        { id: "all", name: "All Contacts" },
        { id: "mine", name: "My Contacts" },
      ]}
      tabMenu={tabMenu}
    />
  );
  const { rerender } = render(
    strip((id) => (id ? { pinned: false, onEdit, onPin } : { pinned: false })),
  );
  const open = () =>
    user.click(screen.getByRole("button", { name: "Options of My Contacts", hidden: true }));
  const items = () =>
    screen
      .getAllByRole("menuitem")
      .map((item) => [item.textContent, item.getAttribute("aria-disabled")]);
  await open();
  expect(items()).toEqual([
    ["Edit", null],
    ["Pin", null],
    ["Clone", "true"],
    ["Close View", "true"],
    ["Delete View", "true"],
  ]);
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  expect(onEdit).toHaveBeenCalledTimes(1);
  rerender(strip(() => ({ pinned: true, onPin })));
  await open();
  await user.click(screen.getByRole("menuitem", { name: "Unpin" }));
  expect(onPin).toHaveBeenCalledTimes(1);
});

test("keeps created and public view groups independently collapsible", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <ViewTabStrip
      viewName="All Contacts"
      views={[
        { id: "all", name: "All Contacts", systemDefined: true },
        { id: "custom", name: "Custom Contacts", category: "created_by_me" },
      ]}
      onViewChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  await user.click(screen.getByRole("menuitem", { name: "Created By Me" }));
  expect(screen.queryByRole("menuitem", { name: "Custom Contacts" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "All Contacts" })).toBeTruthy();
  await user.click(screen.getByRole("menuitem", { name: "Public Views" }));
  expect(screen.queryByRole("menuitem", { name: "All Contacts" })).toBeNull();
  await user.click(screen.getByRole("menuitem", { name: "Created By Me" }));
  await user.click(screen.getByRole("menuitem", { name: "Custom Contacts" }));
  expect(change).toHaveBeenCalledWith("custom");
});

test("menus omit an empty created group and retain custom views when present", async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <ViewTabStrip
      viewName="All Cases"
      views={[{ id: "all", name: "All Cases", systemDefined: true }]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  expect(screen.queryByRole("menuitem", { name: "Created By Me" })).toBeNull();
  await user.keyboard("{Escape}");
  rerender(
    <ViewTabStrip
      viewName="All Cases"
      views={[
        { id: "all", name: "All Cases", systemDefined: true },
        { id: "custom", name: "My custom view", category: "created_by_me" },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  expect(screen.getByRole("menuitem", { name: "Created By Me" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "My custom view" })).toBeTruthy();
});

test("groups views and tells equal names apart by id", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <ViewTabStrip
      viewName="Hot"
      viewId="theirs"
      views={[
        { id: "all", name: "All Leads", systemDefined: true },
        { id: "mine", name: "Hot", category: "created_by_me", favorite: true },
        { id: "theirs", name: "Hot", category: "shared_with_me", userDefault: true },
        { id: "other", name: "Private", category: "other_users_views" },
      ]}
      onViewChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Favourites",
    "Hot",
    "Created By Me",
    "Hot",
    "Shared With Me",
    "Hot",
    "Public Views",
    "All Leads",
    "Other Users' Views",
    "Private",
    "Show custom views as Dropdown",
    expect.stringContaining("New Custom View"),
    expect.stringContaining("Manage Custom View"),
  ]);
});

test("opened views keep a tab after the pinned ones, each with its own commands", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(
    <ViewTabStrip
      viewName="All Contacts"
      viewId="all"
      pinnedViews={["all"]}
      openViews={["new", "gone", "mine"]}
      views={[
        { id: "all", name: "All Contacts" },
        { id: "mine", name: "My Contacts" },
        { id: "new", name: "New This Week" },
      ]}
      tabMenu={(id) => ({ pinned: id === "all", hideEdit: true, onClose: () => onClose(id) })}
    />,
  );
  const strip = document.querySelector("[data-view-tab-strip]");
  expect(
    [...(strip?.querySelectorAll(".group\\/tab") ?? [])].map((tab) => tab.textContent),
  ).toEqual(["All Contacts", "New This Week", "My Contacts"]);
  await user.click(screen.getByRole("button", { name: "Options of My Contacts", hidden: true }));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Pin",
    "Clone",
    "Close View",
    "Delete View",
  ]);
  await user.click(screen.getByRole("menuitem", { name: "Close View" }));
  expect(onClose).toHaveBeenCalledWith("mine");
});

test("stands beside the title as one list, and goes back to tabs", async () => {
  const user = userEvent.setup();
  const choose = vi.fn();
  const change = vi.fn();
  const slot = document.body.appendChild(document.createElement("div"));
  const place = createPageTitleSlot();
  place.set(slot);
  render(
    <PageTitleSlotContext.Provider value={place}>
      <ViewTabStrip
        viewName="All Contacts"
        viewId="all"
        views={[
          { id: "all", name: "All Contacts" },
          { id: "mine", name: "My Contacts" },
        ]}
        closedViews={["mine"]}
        onViewChange={change}
        asDropdown
        onAsDropdown={choose}
        tabMenu={() => ({ pinned: false, onEdit: () => {}, onClose: () => {} })}
      />
    </PageTitleSlotContext.Provider>,
  );
  expect(document.querySelector("[data-view-tab-strip]")).toBeNull();
  const header = within(slot);
  await user.click(header.getByRole("button", { name: "Options of All Contacts" }));
  expect(screen.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
    "Edit",
    "Pin",
    "Clone",
    "Delete View",
  ]);
  await user.keyboard("{Escape}");
  await user.click(header.getByRole("button", { name: "Custom views: All Contacts" }));
  expect(screen.queryByRole("menuitem", { name: "Recently Closed" })).toBeNull();
  await user.click(screen.getByRole("menuitem", { name: "My Contacts" }));
  expect(change).toHaveBeenCalledWith("mine");
  await user.click(header.getByRole("button", { name: "Custom views: All Contacts" }));
  await user.click(screen.getByRole("menuitem", { name: "Show custom views as Tabs" }));
  expect(choose).toHaveBeenCalledWith(false);
  slot.remove();
});

test("uses a white strip background and a rounded light blue-grey selected tab", () => {
  const { container } = render(<ViewTabStrip viewName="Tüm Müşteri Adayları" />);
  const strip = container.querySelector("[data-view-tab-strip]");
  expect(strip?.className).toContain("bg-surface");
  const pill = container.querySelector("[data-view-pill]");
  expect(pill?.className).toContain("rounded-md");
  expect(pill?.className).toContain("bg-(--color-surface-selected)");
});

test("views menu focuses the search box, folds with filled triangles, truncates names and styles action links blue", async () => {
  const user = userEvent.setup();
  const onMenuOpen = vi.fn();
  render(
    <ViewTabStrip
      viewName="All Leads"
      viewId="all"
      views={[
        { id: "all", name: "All Leads with a very long name that truncates", systemDefined: true },
        { id: "mine", name: "My Created View", category: "created_by_me" },
      ]}
      onMenuOpen={onMenuOpen}
      onNew={vi.fn()}
      onManage={vi.fn()}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Custom views" }));
  expect(onMenuOpen).toHaveBeenCalledTimes(1);
  const search = screen.getByRole("textbox", { name: "Search views" });
  expect(document.activeElement).toBe(search);

  // Group header uses filled down triangle, switching to filled right triangle when folded.
  const groupItem = screen.getByRole("menuitem", { name: "Public Views" });
  expect(groupItem.querySelector("svg")?.getAttribute("fill")).toBe("currentColor");
  expect(groupItem.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 8 4.5");
  expect(groupItem.className).toContain("min-h-(--size-list-menu-row-height)");

  const longView = screen.getByRole("menuitem", {
    name: "All Leads with a very long name that truncates",
  });
  expect(longView.querySelector("span.truncate")?.getAttribute("title")).toBe(
    "All Leads with a very long name that truncates",
  );
  const list = longView.closest('[role="group"]');
  expect(list?.className).toContain("overflow-y-auto");
  expect(list?.contains(screen.getByRole("menuitem", { name: "New Custom View" }))).toBe(false);

  await user.click(groupItem);
  expect(groupItem.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 4.5 8");

  expect(screen.getByRole("menuitem", { name: "New Custom View" }).className).toContain(
    "text-primary!",
  );
  expect(screen.getByRole("menuitem", { name: "Manage Custom View" }).className).toContain(
    "text-primary!",
  );
});
