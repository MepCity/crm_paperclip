import type { RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { RecordAccess } from "@/lib/access";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { SheetView } from "./sheet-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

async function setup(
  org: string,
  access?: RecordAccess,
  more: string[] = [],
  order = ["Vendor_Name", "Phone", "Created_Time"],
) {
  const ctx = {
    orgId: `sheet-${org}`,
    orgSlug: "sheet",
    orgName: "Sheet",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const metadata = await fixture.getModule("Vendors");
  const columns = [...order, ...more].map((name) => {
    const field = metadata.fields.find((item) => item.apiName === name);
    if (!field) throw new Error(`Vendors needs ${name}`);
    return field;
  });
  const vendor = await fixture.create("Vendors", { Vendor_Name: "First", Phone: "1" });
  const onSelect = vi.fn();
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <SheetView
        module="Vendors"
        label="Vendors"
        columns={columns}
        activitySummaries={{ [vendor.id]: { kind: "task", activityId: "task-1", date: null } }}
        activityHref={(activity) => `/activity/${activity.activityId}`}
        records={[{ ...vendor, ...(access ? { $access: access } : {}) } as RecordData]}
        linkField="Vendor_Name"
        linkFieldLabel="Vendor Name"
        recordHref={(id) => `/record/${id}`}
        inlineEditable={(field) => field.apiName !== "Created_Time"}
        users={[]}
        ownerNames={{}}
        format={DEFAULT_FORMAT}
        emptyMessage="No Vendors"
        selection={{ ids: [], onChange: onSelect }}
        settings={<button type="button">Columns</button>}
        create={{ label: "Vendor", href: "/create" }}
        footer={{
          total: 31,
          page: 2,
          pageSize: 30,
          recordCount: 1,
          moreRecords: false,
          previousHref: "/previous",
          nextHref: null,
        }}
      />
    </ApiProvider>,
  );
  return { fixture, vendor, onSelect };
}

test("arrow keys walk the cells and Enter edits and saves one of them", async () => {
  const { fixture, vendor } = await setup("edit");
  const user = userEvent.setup();
  expect(screen.queryByRole("columnheader", { name: "#" })).toBeNull();
  expect(screen.getByRole("rowheader").textContent).toBe("Select First");
  const [name, phone] = screen.getAllByRole("gridcell");
  name?.focus();
  await user.keyboard("{ArrowUp}{ArrowRight}");
  expect(document.activeElement).toBe(phone);
  await user.keyboard("{Enter}");
  const input = within(phone as HTMLElement).getByRole("textbox");
  await user.clear(input);
  await user.type(input, "555 10 20{Enter}");
  await waitFor(async () =>
    expect((await fixture.get("Vendors", vendor.id)).fields.Phone).toBe("555 10 20"),
  );
  await waitFor(() => expect(document.activeElement).toBe(phone));
});

test("phone arrow keys follow the name column placed in front of saved columns", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  try {
    await setup("phone-order", undefined, [], ["Phone", "Vendor_Name", "Created_Time"]);
    const [phone, name, created] = screen.getAllByRole("gridcell");
    expect(name?.hasAttribute("data-list-open-column")).toBe(true);
    name?.focus();
    const user = userEvent.setup();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(phone);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(created);
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(document.activeElement).toBe(name);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a field the record page does not edit stays closed and Escape leaves the stored value", async () => {
  const { fixture, vendor } = await setup("cancel");
  const user = userEvent.setup();
  const [name, , created] = screen.getAllByRole("gridcell");
  await user.dblClick(created as HTMLElement);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(created?.getAttribute("aria-readonly")).toBe("true");
  await user.hover(created as HTMLElement);
  expect(created?.getAttribute("title")).toBe("You cannot edit a system-defined field");
  await user.dblClick(name as HTMLElement);
  await user.type(screen.getByRole("textbox"), " changed{Escape}");
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  expect((await fixture.get("Vendors", vendor.id)).fields.Vendor_Name).toBe("First");
});

test("a record the reader may not change has no editable cell", async () => {
  await setup("access", "read");
  await userEvent.setup().dblClick(screen.getAllByRole("gridcell")[1] as HTMLElement);
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a cell opens without buttons and a click elsewhere saves it", async () => {
  const { fixture, vendor } = await setup("outside");
  const user = userEvent.setup();
  const [name, phone] = screen.getAllByRole("gridcell") as [HTMLElement, HTMLElement];
  await user.dblClick(phone);
  expect(within(phone).queryAllByRole("button")).toEqual([]);
  const input = within(phone).getByRole("textbox");
  // A click in the box itself is part of the editing.
  await user.click(input);
  await user.clear(input);
  await user.type(input, "0212 555 10 20");
  expect((await fixture.get("Vendors", vendor.id)).fields.Phone).toBe("1");
  await user.click(name);
  await waitFor(async () =>
    expect((await fixture.get("Vendors", vendor.id)).fields.Phone).toBe("0212 555 10 20"),
  );
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  expect(document.activeElement).toBe(name);
});

test("Tab saves a cell and an incomplete one stays open", async () => {
  const { fixture, vendor } = await setup("tab");
  const user = userEvent.setup();
  const [name] = screen.getAllByRole("gridcell") as [HTMLElement];
  await user.dblClick(name);
  const input = within(name).getByRole("textbox");
  await user.clear(input);
  await user.keyboard("{Tab}");
  await waitFor(() => expect(within(name).getByRole("textbox")).toBeTruthy());
  expect((await fixture.get("Vendors", vendor.id)).fields.Vendor_Name).toBe("First");
  await user.type(within(name).getByRole("textbox"), "Çınar{Tab}");
  await waitFor(async () =>
    expect((await fixture.get("Vendors", vendor.id)).fields.Vendor_Name).toBe("Çınar"),
  );
  await waitFor(() => expect(document.activeElement).toBe(name));
});

test("a chosen option is saved at once", async () => {
  const { fixture, vendor } = await setup("option", undefined, ["GL_Account"]);
  const user = userEvent.setup();
  const cell = screen.getAllByRole("gridcell")[3] as HTMLElement;
  await user.dblClick(cell);
  const option = (await screen.findAllByRole("option")).find(
    (item) => !/none/i.test(item.textContent ?? ""),
  ) as HTMLElement;
  await user.click(option);
  await waitFor(async () =>
    expect((await fixture.get("Vendors", vendor.id)).fields.GL_Account).toBeTruthy(),
  );
  await waitFor(() => expect(within(cell).queryByRole("button")).toBeNull());
});

test("rows can be ticked, columns managed and records created from the sheet", async () => {
  const { vendor, onSelect } = await setup("chrome");
  const user = userEvent.setup();
  expect(screen.getByRole("button", { name: "Columns" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Vendor" }).getAttribute("href")).toBe("/create");
  await user.click(screen.getByRole("checkbox", { name: /First/ }));
  expect(onSelect).toHaveBeenLastCalledWith([vendor.id]);
  await user.click(screen.getByRole("checkbox", { name: /all rows/i }));
  expect(onSelect).toHaveBeenLastCalledWith([vendor.id]);
  expect(within(screen.getByRole("rowheader")).getAllByRole("button")).toHaveLength(1);
});

test("shows the activity, selection and actions before the first field", async () => {
  await setup("leading");
  const user = userEvent.setup();
  const grid = screen.getByRole("grid");
  const row = within(grid).getAllByRole("row")[1] as HTMLElement;
  const badge = within(row).getByRole("link", { name: /task/i });
  expect(badge.getAttribute("href")).toBe("/activity/task-1");
  expect(row.children[0]?.contains(badge)).toBe(true);
  const checkbox = within(row).getByRole("checkbox", { name: /First/ });
  expect(row.children[1]?.contains(checkbox)).toBe(true);
  const tools = within(row).getByRole("button", { name: /record actions/i });
  tools.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("menuitem", { name: "Edit" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement === tools).toBe(true));
  expect(within(row).getByRole("button", { name: /activity/i })).toBeTruthy();
});
