import type { RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { ModuleBoard } from "./module-board";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));
beforeEach(() => push.mockReset());
afterEach(cleanup);

async function setup(
  org: string,
  withView = true,
  seed?: (
    fixture: ReturnType<typeof createFixtureRecordService>,
    bare: RecordData,
  ) => Promise<void>,
) {
  const ctx = {
    orgId: `module-board-${org}`,
    orgSlug: "board",
    orgName: "Board",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const metadata = await fixture.getModule("Vendors");
  const field = metadata.fields.find(
    (item) => item.dataType === "picklist" && item.views.view && !item.readOnly,
  );
  if (!field?.picklist) throw new Error("Vendors needs a picklist for this test");
  const option = field.picklist.find((item) => item.storedValue !== "-None-");
  if (!option) throw new Error("The picklist needs an option for this test");
  if (withView)
    await fixture.createKanbanView("Vendors", {
      name: "By choice",
      categorizeBy: field.apiName,
      aggregateBy: null,
      headerStyle: "mono_color",
      fields: ["Vendor_Name"],
      sharedTo: "only_me",
    });
  const bare = await fixture.create("Vendors", { Vendor_Name: "Bare vendor" });
  await seed?.(fixture, bare);
  const onExit = vi.fn();
  const onSelect = vi.fn();
  const viewId = (await fixture.listViews("Vendors"))[0]?.id as string;
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <ModuleBoard
        metadata={metadata}
        orgSlug={ctx.orgSlug}
        ownerNames={{}}
        viewId={viewId}
        perPage={10}
        linkField="Vendor_Name"
        createLabel="Create Vendor"
        createHref="/create"
        recordHref={(id) => `/record/${id}`}
        selection={{ ids: [], onChange: onSelect }}
        onExit={onExit}
      />
    </ApiProvider>,
  );
  return { fixture, field, option, bare, onExit, onSelect };
}

test("records without a value have a column of their own and a drop gives them one", async () => {
  const { fixture, field, option, bare, onSelect } = await setup("drop");
  const unaccounted = await screen.findByRole("region", { name: "Unaccounted" });
  const link = await within(unaccounted).findByRole("link", { name: "Bare vendor" });
  expect(link.getAttribute("href")).toBe(`/record/${bare.id}`);
  const card = link.closest("article") as HTMLElement;
  fireEvent.click(within(card).getByRole("checkbox"));
  expect(onSelect).toHaveBeenCalledWith([bare.id]);

  const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
  fireEvent.dragStart(card, { dataTransfer });
  fireEvent.drop(screen.getByRole("region", { name: option.displayValue }), { dataTransfer });
  await waitFor(async () =>
    expect((await fixture.get("Vendors", bare.id)).fields[field.apiName]).toBe(option.storedValue),
  );
  await within(screen.getByRole("region", { name: option.displayValue })).findByRole("link", {
    name: "Bare vendor",
  });
});

test("Create in a column starts the record with the value of the column", async () => {
  const { field, option } = await setup("create");
  const column = await screen.findByRole("region", { name: option.displayValue });
  fireEvent.click(within(column).getByRole("button", { name: "Create Vendor" }));
  expect(push).toHaveBeenCalledWith(
    `/create?${new URLSearchParams({ [field.apiName]: option.storedValue })}`,
  );
});

test("a module without a Kanban view asks for one and leaves when that is cancelled", async () => {
  const { onExit } = await setup("settings", false);
  await screen.findByRole("dialog", { name: "Kanban View - Settings" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(onExit).toHaveBeenCalled());
});

test("the overdue marker requires a linked open overdue activity", async () => {
  await setup("activities", true, async (fixture, bare) => {
    const other = await fixture.create("Vendors", { Vendor_Name: "Completed only" });
    await fixture.create("Tasks", {
      Subject: "Past due",
      Due_Date: "2000-01-01",
      What_Id: { module: "Vendors", id: bare.id },
    });
    await fixture.create("Tasks", {
      Subject: "Finished",
      Status: "Completed",
      Due_Date: "2000-01-01",
      What_Id: { module: "Vendors", id: other.id },
    });
  });
  const card = (name: string) =>
    within(screen.getByRole("link", { name }).closest("article") as HTMLElement);
  await screen.findByRole("img", { name: "Open overdue activity" });
  expect(card("Bare vendor").getByRole("img", { name: "Open overdue activity" })).toBeTruthy();
  expect(card("Completed only").queryByRole("img", { name: "Open overdue activity" })).toBeNull();
  expect(card("Completed only").getByRole("button", { name: /Add activity/ })).toBeTruthy();
});
