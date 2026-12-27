import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import type { SplitView as SavedSplitView } from "@crm/core/split-views/types";
import { cleanup, configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { PreferenceProvider } from "@/lib/preferences";
import { render } from "@/test/render";
import { SplitToolbar } from "./split-toolbar";
import { SplitView } from "./split-view";
import { SplitViewPage } from "./split-view-page";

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
configure({ asyncUtilTimeout: 5000 });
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

async function mount(
  records: RecordInput[] = [],
  language: "en" | "tr" = "en",
  page?: { splitId?: string },
) {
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
  const changeModuleViews = vi.fn(async () => {});
  const service = createClientRecordService(fixture, {
    listUsers: async () => [user] as never,
    changeModuleViews,
  });
  function Page() {
    const [ids, setIds] = useState<string[]>([]);
    return (
      <>
        <SplitToolbar module="Vendors" fields={metadata.fields} />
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
          selection={{ ids, onChange: setIds }}
        />
      </>
    );
  }
  render(
    <LanguageProvider language={language}>
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        {page ? (
          <PreferenceProvider orgSlug={ctx.orgSlug} userId={ctx.userId}>
            <SplitViewPage
              {...page}
              orgSlug={ctx.orgSlug}
              module="Vendors"
              plural="Vendors"
              linkField="Vendor_Name"
            />
          </PreferenceProvider>
        ) : (
          <Page />
        )}
      </ApiProvider>
    </LanguageProvider>,
  );
  return { fixture, changeModuleViews };
}
const vendors = (count: number, fields: RecordInput = {}) =>
  Array.from({ length: count }, (_, index) => ({ Vendor_Name: `Vendor ${index}`, ...fields }));
const part = (name: string) => screen.findByRole("region", { name });

test("the first split view is described on its own page and divides by users", async () => {
  await mount(vendors(2));
  expect(
    (await screen.findByRole("link", { name: "Create Split View" })).getAttribute("href"),
  ).toBe("/crm/split/tab/Vendors/split-views/create");
  cleanup();
  await mount([], "en", {});
  const page = within(await screen.findByRole("region", { name: "Create Split View" }));
  const save = page.getByRole<HTMLButtonElement>("button", { name: "Save" });
  expect(page.queryByRole("button", { name: "Back" })).toBeNull();
  expect(
    page.getByRole("button", { name: "Choose how records are divided into groups." }),
  ).toBeTruthy();
  expect(page.getByRole("radiogroup", { name: /share/i })).toBeTruthy();
  await userEvent.type(page.getByRole("textbox", { name: /Name/ }), "Owners");
  expect(save.disabled).toBe(true);
  await userEvent.click(page.getByRole("button", { name: /Split By/ }));
  await userEvent.click(await screen.findByRole("option", { name: "Vendor Owner" }));
  await userEvent.click(page.getByRole("button", { name: "Splits" }));
  await userEvent.click(await screen.findByRole("option", { name: /The Author/ }));
  await userEvent.keyboard("{Escape}");
  // One division is not a split.
  expect(save.disabled).toBe(true);
  await userEvent.click(page.getByRole("button", { name: "Cancel" }));
  const question = within(await screen.findByRole("alertdialog", { name: "Discard changes?" }));
  await userEvent.click(question.getByRole("button", { name: "No" }));
  expect(push).not.toHaveBeenCalled();
});

test("criteria divisions are finished one by one and saved with their conditions", async () => {
  const { changeModuleViews } = await mount([], "en", {});
  const page = within(await screen.findByRole("region", { name: "Create Split View" }));
  await userEvent.type(page.getByRole("textbox", { name: /^Name/ }), "Phones");
  await userEvent.click(page.getByRole("radio", { name: "Criteria" }));
  const add = page.getByRole("button", { name: "New Split" });
  const save = page.getByRole<HTMLButtonElement>("button", { name: "Save" });
  for (const comparator of ["is_empty", "is_not_empty"]) {
    // One is written at a time.
    if (comparator === "is_not_empty") await userEvent.click(add);
    expect(add).toHaveProperty("disabled", true);
    const card = within(page.getByRole("group", { name: "Create Split" }));
    const done = card.getByRole<HTMLButtonElement>("button", { name: "Done" });
    expect(done.disabled).toBe(true);
    await userEvent.type(card.getByRole("textbox", { name: /^Name/ }), comparator);
    await userEvent.click(card.getByRole("button", { name: "+ Add condition" }));
    await userEvent.selectOptions(card.getByRole("combobox", { name: "Field 1" }), "Phone");
    await userEvent.selectOptions(card.getByRole("combobox", { name: "Operator 1" }), comparator);
    expect(save.disabled).toBe(true);
    await userEvent.click(done);
  }
  await userEvent.click(page.getByRole("button", { name: "Edit split is_empty" }));
  expect(save.disabled).toBe(true);
  const again = within(page.getByRole("group", { name: "Create Split" }));
  await userEvent.type(again.getByRole("textbox", { name: /^Name/ }), " now");
  await userEvent.click(again.getByRole("button", { name: "Done" }));
  await userEvent.click(save);
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({
    method: "POST",
    path: "/crm/v2.2/split_views",
    body: {
      module: "Vendors",
      name: "Phones",
      sharing: only,
      basis: "criteria",
      field: null,
      parts: [
        ["is_empty now", "is_empty"],
        ["is_not_empty", "is_not_empty"],
      ].map(([name, comparator]) => ({
        name,
        criteria: { field: "Phone", comparator, value: null },
      })),
    },
  });
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith(
      expect.stringMatching(/\/list\?presentation=split&split=split-new$/),
    ),
  );
  // The module opens split from now on, without anything in the address.
  expect(changeModuleViews).toHaveBeenCalledWith("Vendors", {
    settings: { presentation: "split" },
  });
});

test("a changed split view keeps what the page does not show, and only its editor opens it", async () => {
  stored.views = [saved];
  await mount([], "en", { splitId: "split-1" });
  const page = within(await screen.findByRole("region", { name: /By owner/ }));
  await userEvent.type(page.getByRole("textbox", { name: /^Name/ }), " 2");
  await userEvent.click(page.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({
    method: "PUT",
    body: { name: "By owner 2", perPart: 10, revision: 4, parts: saved.parts },
  });
  cleanup();
  stored.views = [{ ...saved, editable: false }];
  await mount([], "en", { splitId: "split-1" });
  expect(await screen.findByTestId("access-denied")).toBeTruthy();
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
      await userEvent.click(within(dialog).getByRole("checkbox", { name: "Apply to all splits" }));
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
  expect((await part("Bölme 1")).textContent).toContain("gizlenen");
  expect(
    within(await part("Without phone")).queryByRole("button", { name: /^Sütunları yönet/ }),
  ).toBeNull();
});
