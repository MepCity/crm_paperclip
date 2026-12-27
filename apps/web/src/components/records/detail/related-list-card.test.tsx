import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { PreferenceProvider } from "@/lib/preferences";
import { consumeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import type { RelatedListDefinition } from "@/modules/types";
import { render } from "@/test/render";
import { RelatedListCard } from "./related-list-card";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

const base: RelatedListDefinition = {
  id: "contacts",
  title: "Contacts",
  moduleKey: "M2",
  order: 1,
  targetId: "contacts-target",
  emptyStateText: "No records found",
};

it("renders the title as a labelled section heading with the empty state", () => {
  render(<RelatedListCard definition={base} />);
  const section = screen.getByRole("region", { name: "Contacts" });
  expect(section.id).toBe("contacts-target");
  expect(within(section).getByRole("heading", { name: "Contacts" })).toBeTruthy();
  expect(screen.getByText("No records found")).toBeTruthy();
});

it("shows the loading text instead of the empty state", () => {
  render(<RelatedListCard definition={{ ...base, loadingText: "Loading..." }} />);
  expect(screen.getByText("Loading...")).toBeTruthy();
  expect(screen.queryByText("No records found")).toBeNull();
});

it("renders preview rows with record links", () => {
  render(
    <RelatedListCard
      definition={{
        ...base,
        tableColumns: [
          { id: "name", label: "Name", cellKind: "recordLink" },
          { id: "city", label: "City" },
        ],
        tablePreviewRows: [
          { id: "r1", cells: { name: "Alpha", city: "Paris" }, recordLink: { href: "/c/1" } },
          { id: "r2", cells: { name: "Beta", city: "Rome" }, recordLink: { href: "/c/2" } },
        ],
      }}
    />,
  );
  expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "City" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Alpha" }).getAttribute("href")).toBe("/c/1");
  expect(screen.getByRole("link", { name: "Beta" }).getAttribute("href")).toBe("/c/2");
  expect(screen.getByText("Paris")).toBeTruthy();
  expect(screen.queryByText("No records found")).toBeNull();
});

it("shows only the column headers and empty text for an empty table", () => {
  render(
    <RelatedListCard
      definition={{ ...base, showEmptyTable: true, tableColumns: [{ id: "name", label: "Name" }] }}
    />,
  );
  expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
  expect(screen.getByText("No records found")).toBeTruthy();
});

it("runs control actions by role and name", () => {
  const onAdd = vi.fn();
  const onExpand = vi.fn();
  render(
    <RelatedListCard
      definition={{
        ...base,
        upperControls: [
          { id: "add", label: "Add Contact", type: "button", moduleKey: "M2", onAction: onAdd },
          {
            id: "expand",
            label: "Expand",
            type: "icon-button",
            moduleKey: "M2",
            onAction: onExpand,
          },
        ],
      }}
    />,
  );
  const add = screen.getByRole("button", { name: "Add Contact" });
  expect(add.querySelector("span[data-related-action-label]")?.textContent).toBe("Add Contact");
  expect(add.matches("[data-related-action-label]")).toBe(false);
  fireEvent.click(add);
  fireEvent.click(screen.getByRole("button", { name: "Expand" }));
  expect(onAdd).toHaveBeenCalledTimes(1);
  expect(onExpand).toHaveBeenCalledTimes(1);
});

it.each(["Price_Books"] as const)(
  "keeps unsupported %s activity Add New controls inactive",
  (module) => {
    render(
      <RelatedListCard
        definition={{
          ...base,
          id: "open-activities",
          title: "Open Activities",
          moduleKey: "M5",
          upperControls: [
            { id: "add-new", label: "Add New", type: "split-button", moduleKey: "M5" },
          ],
        }}
        context={{
          orgSlug: "example",
          module,
          record: { id: "parent-1", fields: {} },
          recordPath: () => "/parent",
        }}
      />,
    );
    const card = screen.getByRole("region", { name: "Open Activities" });
    for (const label of ["Add New", "More"]) {
      const control = within(card).getByRole("button", { name: label });
      expect(control.getAttribute("data-later-module")).toBe("M5");
      expect(control.getAttribute("aria-disabled")).toBe("true");
    }
  },
);

it("lists activity columns with their counts and empty texts", () => {
  render(
    <RelatedListCard
      definition={{
        ...base,
        activityColumns: [
          { id: "tasks", title: "Open Tasks", count: 3, emptyText: "No tasks" },
          { id: "calls", title: "Calls", count: 0, emptyText: "No calls" },
        ],
      }}
    />,
  );
  expect(screen.getByText("Open Tasks")).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.getByText("No tasks")).toBeTruthy();
  expect(screen.getByText("No calls")).toBeTruthy();
});

it("switches subtabs", () => {
  render(
    <RelatedListCard
      definition={{
        ...base,
        subtabs: [
          { id: "a", label: "First" },
          { id: "b", label: "Second" },
        ],
      }}
    />,
  );
  const first = screen.getByRole("tab", { name: "First" });
  const second = screen.getByRole("tab", { name: "Second" });
  expect(first.getAttribute("aria-selected")).toBe("true");
  fireEvent.click(second);
  expect(second.getAttribute("aria-selected")).toBe("true");
  expect(first.getAttribute("aria-selected")).toBe("false");
});

it("uses a custom body when renderBody returns content", () => {
  render(<RelatedListCard definition={{ ...base, renderBody: () => <p>Custom body</p> }} />);
  expect(screen.getByText("Custom body")).toBeTruthy();
  expect(screen.queryByText("No records found")).toBeNull();
});

it("starts a new record of the list with this one filled in", () => {
  const navigate = vi.fn();
  render(
    <RelatedListCard
      definition={{ ...base, id: "sales-orders", title: "Sales Orders" }}
      context={{
        orgSlug: "example",
        module: "Quotes",
        record: { id: "q1", fields: { Subject: "Offer" } },
        recordPath: () => "/parent",
        navigate,
      }}
    />,
  );
  expect(screen.getByRole("button", { name: "Assign" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "New" }));
  expect(navigate).toHaveBeenCalledOnce();
  const [path] = navigate.mock.calls[0] as [string];
  expect(path).toContain("example");
  expect(consumeRecordCreatePrefill("example", "Sales_Orders")?.fields).toEqual({
    Quote_Name: { module: "Quotes", id: "q1", name: "Offer" },
  });
});

it("opens the same meeting form with the parent prefilled and saves it from the card", async () => {
  const context = {
    orgId: "activity-card-test",
    orgSlug: "activity-card-test",
    orgName: "Activity Card Test",
    userId: "member",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(context);
  const parent = await fixture.create("Leads", { Last_Name: "Meeting Parent", Company: "Example" });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const create = vi.spyOn(service, "create");
  render(
    <PreferenceProvider orgSlug={context.orgSlug} userId={context.userId}>
      <ApiProvider orgSlug={context.orgSlug} service={service}>
        <RelatedListCard
          definition={{
            ...base,
            id: "open-activities",
            title: "Open Activities",
            upperControls: [{ id: "add-new", label: "Add New", type: "split-button" }],
          }}
          context={{
            orgSlug: context.orgSlug,
            module: "Leads",
            record: parent,
            recordPath: () => "/parent",
          }}
        />
      </ApiProvider>
    </PreferenceProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "More" }));
  await user.click(screen.getByRole("menuitem", { name: "Meeting" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Meeting Information" }));
  expect(await dialog.findByRole("textbox", { name: "Contact Name" })).toHaveProperty(
    "value",
    "Meeting Parent",
  );
  await user.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(create.mock.calls[0]).toEqual([
    "Events",
    expect.objectContaining({
      Who_Id: expect.objectContaining({ module: "Leads", id: parent.id }),
    }),
  ]);
});
