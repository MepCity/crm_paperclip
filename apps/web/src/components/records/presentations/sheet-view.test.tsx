import type { RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { RecordAccess } from "@/lib/access";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { SheetView } from "./sheet-view";

afterEach(cleanup);

async function setup(org: string, access?: RecordAccess) {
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
  const columns = ["Vendor_Name", "Phone", "Created_Time"].map((name) => {
    const field = metadata.fields.find((item) => item.apiName === name);
    if (!field) throw new Error(`Vendors needs ${name}`);
    return field;
  });
  const vendor = await fixture.create("Vendors", { Vendor_Name: "First", Phone: "1" });
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <SheetView
        module="Vendors"
        label="Vendors"
        columns={columns}
        records={[{ ...vendor, ...(access ? { $access: access } : {}) } as RecordData]}
        linkField="Vendor_Name"
        linkFieldLabel="Vendor Name"
        recordHref={(id) => `/record/${id}`}
        inlineEditable={(field) => field.apiName !== "Created_Time"}
        users={[]}
        ownerNames={{}}
        format={DEFAULT_FORMAT}
        emptyMessage="No Vendors"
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
  return { fixture, vendor };
}

test("arrow keys walk the cells and Enter edits and saves one of them", async () => {
  const { fixture, vendor } = await setup("edit");
  const user = userEvent.setup();
  expect(screen.getByRole("rowheader").textContent).toBe("31");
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

test("a field the record page does not edit stays closed and Escape leaves the stored value", async () => {
  const { fixture, vendor } = await setup("cancel");
  const user = userEvent.setup();
  const [name, , created] = screen.getAllByRole("gridcell");
  await user.dblClick(created as HTMLElement);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(created?.getAttribute("aria-readonly")).toBe("true");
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
