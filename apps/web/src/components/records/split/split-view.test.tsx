import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import type { SplitView as SavedSplitView } from "@crm/core/split-views/types";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { SplitToolbar } from "./split-toolbar";
import { SplitView } from "./split-view";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const ctx = {
  orgId: "split-org",
  orgSlug: "split",
  orgName: "Split",
  userId: "author",
  role: "admin" as const,
};
const user = { userId: "author", name: "The Author", email: "author@example.test" };
const only = { access: "only_me", userIds: [], roleIds: [] } as const;
const saved: SavedSplitView = {
  id: "split-1",
  module: "Vendors",
  name: "By owner",
  sharing: only,
  basis: "criteria",
  field: null,
  perPart: 10,
  parts: [
    {
      name: "With phone",
      criteria: { field: "Phone", comparator: "is_not_empty", value: null },
      columns: ["Vendor_Name", "Phone"],
    },
    {
      name: "Without phone",
      criteria: { field: "Phone", comparator: "is_empty", value: null },
      columns: ["Vendor_Name"],
    },
  ],
  revision: 4,
  createdBy: "author",
  editable: true,
  deletable: true,
};

let stored: { views: SavedSplitView[]; defaultId: string | null };
let calls: { method: string; path: string; body: never }[];
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/list");
  stored = { views: [], defaultId: null };
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(String(url), "http://localhost");
    const method = init?.method ?? "GET";
    if (method === "GET") return Response.json({ data: stored });
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: pathname, body: body as never });
    const id = pathname.split("/").at(-1);
    if (method === "DELETE") {
      stored = { ...stored, views: stored.views.filter((view) => view.id !== id) };
      return new Response(null, { status: 204 });
    }
    if (id === "default") {
      stored = { ...stored, defaultId: body.viewId };
      return new Response(null, { status: 204 });
    }
    const view = { ...saved, ...body, id: method === "POST" ? "split-new" : id };
    stored = {
      ...stored,
      views: [...stored.views.filter((other) => other.id !== view.id), view],
    };
    return Response.json({ data: view });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mount(records: RecordInput[] = [], language: "en" | "tr" = "en") {
  const fixture = createFixtureRecordService(
    { ...ctx, orgId: `split-${crypto.randomUUID()}` },
    { listMemberIds: async () => [ctx.userId] },
  );
  const existing = await fixture.list("Vendors", { viewId: "all-vendors", page: 1, perPage: 100 });
  // One of them is locked and stays; it has a phone number.
  await fixture.delete(
    "Vendors",
    existing.records
      .filter((record) => record.fields.Locked__s !== true)
      .map((record) => record.id),
  );
  for (const record of records) await fixture.create("Vendors", record);
  const metadata = await fixture.getModule("Vendors");
  const service = createClientRecordService(fixture, { listUsers: async () => [user] as never });
  const onExit = vi.fn();
  function Page() {
    const [ids, setIds] = useState<string[]>([]);
    return (
      <>
        <SplitToolbar
          module="Vendors"
          fields={metadata.fields}
          initialColumns={["Vendor_Name", "Phone"]}
        />
        <output>{ids.length}</output>
        <SplitView
          metadata={metadata}
          orgSlug={ctx.orgSlug}
          ownerNames={{ author: "The Author" }}
          viewId="all-vendors"
          linkField="Vendor_Name"
          createLabel="Create Vendor"
          createHref="/create"
          recordHref={(id) => `/record/${id}`}
          onExit={onExit}
          columns={["Vendor_Name", "Phone"]}
          selection={{ ids, onChange: setIds }}
        />
      </>
    );
  }
  render(
    <LanguageProvider language={language}>
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <Page />
      </ApiProvider>
    </LanguageProvider>,
  );
  return { onExit, fixture };
}
const vendors = (count: number, fields: RecordInput = {}) =>
  Array.from({ length: count }, (_, index) => ({ Vendor_Name: `Vendor ${index}`, ...fields }));
const part = (name: string) => screen.findByRole("region", { name });

test("the first split view starts with its form and divides by users", async () => {
  await mount(vendors(2));
  const dialog = await screen.findByRole("dialog", { name: "Create Split View" });
  const save = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save" });
  await userEvent.type(within(dialog).getByRole("textbox", { name: /Name/ }), "Owners");
  expect(save.disabled).toBe(true);
  await userEvent.selectOptions(
    within(dialog).getByRole("combobox", { name: "Split By" }),
    "Owner",
  );
  await userEvent.click(within(dialog).getByRole("button", { name: "Divisions" }));
  await userEvent.click(await screen.findByRole("option", { name: /The Author/ }));
  await userEvent.keyboard("{Escape}");
  // One division is not a split.
  expect(save.disabled).toBe(true);
  await userEvent.click(within(dialog).getByRole("radio", { name: "Criteria" }));
  expect(within(dialog).getAllByRole("group", { name: /^Division/ })).toHaveLength(2);
  expect(save.disabled).toBe(true);
});

test("criteria divisions are saved with their own names and conditions", async () => {
  await mount(vendors(1));
  const dialog = await screen.findByRole("dialog", { name: "Create Split View" });
  await userEvent.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Phones");
  await userEvent.click(within(dialog).getByRole("radio", { name: "Criteria" }));
  for (const [index, comparator] of ["is_empty", "is_not_empty"].entries()) {
    const division = within(dialog).getByRole("group", { name: `Division ${index + 1}` });
    await userEvent.type(
      within(division).getByRole("textbox", { name: /Division name/ }),
      comparator,
    );
    await userEvent.click(within(division).getByRole("button", { name: "+ Add condition" }));
    await userEvent.selectOptions(
      within(division).getByRole("combobox", { name: "Field 1" }),
      "Phone",
    );
    await userEvent.selectOptions(
      within(division).getByRole("combobox", { name: "Operator 1" }),
      comparator,
    );
  }
  await userEvent.selectOptions(
    within(dialog).getByRole("combobox", { name: "Records per division" }),
    "50",
  );
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toEqual({
    method: "POST",
    path: "/crm/v2.2/split_views",
    body: {
      module: "Vendors",
      name: "Phones",
      sharing: only,
      basis: "criteria",
      field: null,
      perPart: 50,
      parts: ["is_empty", "is_not_empty"].map((comparator) => ({
        name: comparator,
        criteria: { field: "Phone", comparator, value: null },
        columns: ["Vendor_Name", "Phone"],
      })),
    },
  });
  expect(await part("is_empty")).toBeTruthy();
  expect(new URLSearchParams(window.location.search).get("split")).toBe("split-new");
});

test("each part has its own page, count and chart, and shares one selection", async () => {
  stored.views = [saved];
  await mount([...vendors(11, { Phone: "555" }), { Vendor_Name: "Silent" }]);
  const withPhone = await part("With phone");
  const without = await part("Without phone");
  expect(await within(withPhone).findByText("(12)")).toBeTruthy();
  expect(await within(without).findByText("(1)")).toBeTruthy();
  expect(within(withPhone).getAllByRole("link", { name: /Vendor/ })).toHaveLength(10);
  // Criteria do not say what a new record would need.
  expect(within(withPhone).queryByRole("button", { name: /Create/ })).toBeNull();
  await userEvent.click(within(withPhone).getByRole("button", { name: /^Next/ }));
  await waitFor(() =>
    expect(within(withPhone).getAllByRole("link", { name: /Vendor/ })).toHaveLength(2),
  );
  expect(within(without).getByRole("link", { name: "Silent" })).toBeTruthy();
  await userEvent.click(within(without).getByRole("checkbox", { name: /Silent/ }));
  await userEvent.click(within(withPhone).getByRole("checkbox", { name: /^Select all/ }));
  expect(screen.getByRole("status").textContent).toBe("3");
  await userEvent.click(within(without).getByRole("button", { name: "Chart of Without phone" }));
  expect(await within(without).findByRole("combobox", { name: "Chart type" })).toBeTruthy();
  expect(within(withPhone).getByRole("table")).toBeTruthy();
});

test("columns change for one part or for all of them", async () => {
  stored.views = [saved];
  await mount(vendors(1));
  const chooseEmail = async (all: boolean) => {
    const without = await part("Without phone");
    await userEvent.click(within(without).getByRole("button", { name: /^Manage columns/ }));
    const dialog = await screen.findByRole("dialog", { name: /Without phone/ });
    if (all)
      await userEvent.click(
        within(dialog).getByRole("checkbox", { name: "Apply to all divisions" }),
      );
    else await userEvent.click(within(dialog).getByRole("checkbox", { name: "Email" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  };
  await chooseEmail(false);
  await waitFor(() => expect(calls).toHaveLength(1));
  const columns = (index: number) =>
    ((calls[index]?.body as SavedSplitView | undefined)?.parts ?? []).map((item) => item.columns);
  expect(columns(0)).toEqual([
    ["Vendor_Name", "Phone"],
    ["Vendor_Name", "Email"],
  ]);
  expect(calls[0]).toMatchObject({ method: "PUT", body: { revision: 4 } });
  await within(await part("Without phone")).findByRole("columnheader", { name: "Email" });
  await chooseEmail(true);
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(columns(1)).toEqual([
    ["Vendor_Name", "Email"],
    ["Vendor_Name", "Email"],
  ]);
});

test("a new record takes the value of its part, unless nobody may choose it", async () => {
  const parts = [
    { value: "author", columns: ["Vendor_Name"] },
    { value: "gone", columns: ["Vendor_Name"] },
  ];
  stored.views = [
    { ...saved, basis: "field", field: "Owner", parts },
    { ...saved, id: "split-2", name: "Makers", basis: "field", field: "Created_By", parts },
  ];
  await mount(vendors(2, { Owner: "author" }));
  const mine = await part("The Author");
  expect(await within(mine).findByText("(3)")).toBeTruthy();
  expect(within(await part("gone")).getByText("(0)")).toBeTruthy();
  await userEvent.click(within(mine).getByRole("button", { name: /^Create Vendor/ }));
  expect(push).toHaveBeenCalledWith("/create?Owner=author");
  cleanup();
  window.history.replaceState(null, "", "/list?split=split-2");
  await mount(vendors(1));
  expect(within(await part("The Author")).queryByRole("button", { name: /^Create/ })).toBeNull();
});

test("opens the default and deletes several views at once", async () => {
  const second = { ...saved, id: "split-2", name: "Second" };
  stored = {
    views: [saved, second, { ...saved, id: "split-3", name: "Boss", deletable: false }],
    defaultId: "split-2",
  };
  await mount(vendors(1));
  const select = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Split views" });
  expect(select.value).toBe("split-2");
  await userEvent.selectOptions(select, "Manage Split Views");
  const dialog = await screen.findByRole("dialog", { name: "Manage Split Views" });
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Open Boss by default" }));
  await waitFor(() => expect(stored.defaultId).toBe("split-3"));
  expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: "Boss" }).disabled).toBe(
    true,
  );
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "By owner" }));
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Second" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await userEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
  );
  await waitFor(() => expect(stored.views.map((view) => view.id)).toEqual(["split-3"]));
});

test("says that a part is hidden without naming it, in Turkish too", async () => {
  stored.views = [
    {
      ...saved,
      editable: false,
      parts: [{ columns: [], concealed: true }, saved.parts[1] as SavedSplitView["parts"][number]],
    },
  ];
  await mount(vendors(1), "tr");
  expect((await part("Bölüm 1")).textContent).toContain("gizlenen");
  expect(
    within(await part("Without phone")).queryByRole("button", { name: /^Sütunları yönet/ }),
  ).toBeNull();
});
