import { buildAccessSnapshot, type ClientPermissions, standardPermissions } from "@crm/core/access";
import type { ViewUserStateChange } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PermissionsProvider } from "@/lib/access/permissions";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { CustomViewPage, ManageViewsPage } from "./custom-view-page";

const navigation = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

// The page typed into is large; a busy computer needs longer than a second for a step.
configure({ asyncUtilTimeout: 5000 });

const ctx = {
  orgId: "org-1",
  orgSlug: "org-1",
  orgName: "Org",
  userId: "user-1",
  role: "admin" as const,
};
let orgId = "";
beforeEach(() => {
  orgId = crypto.randomUUID();
  resetPreferenceStoreForTests();
  localStorage.clear();
  navigation.push.mockClear();
});
afterEach(cleanup);

function accessOf(userId: string, hidden: string[]) {
  return buildAccessSnapshot({
    orgId,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: hidden.map((field) => ({ module: "Leads", field, access: "hidden" as const })),
    roles: [{ id: "sales", name: "Satış", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId, roleId: "sales", profileId: "p" }],
    groupMembers: [],
    defaults: [{ module: "Leads", level: "public_read_write_delete" }],
    rules: [],
  });
}
const recordsOf = (userId = ctx.userId, hidden?: string[]) =>
  createFixtureRecordService(
    { ...ctx, orgId, userId },
    hidden || userId !== ctx.userId ? { access: async () => accessOf(userId, hidden ?? []) } : {},
  );
const own = { access: "only_me", userIds: [], roleIds: [] } as const;

/** A page of the views of Leads as one person sees it, against the real record service. */
function show(page: ReactNode, records = recordsOf()) {
  const changeViewState = vi.fn(
    async (_module: string, _viewId: string, _change: ViewUserStateChange) => {},
  );
  const service = createClientRecordService(records, {
    listUsers: async () => [{ userId: ctx.userId, name: "Ayşe", email: "a@example.test" }],
    changeViewState,
    listViewShareSubjects: async () => ({
      users: [{ id: "rep", name: "Barış" }],
      roles: [{ id: "sales", name: "Satış" }],
    }),
  });
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <PreferenceProvider orgSlug={ctx.orgSlug} userId={ctx.userId}>
        {page}
      </PreferenceProvider>
    </ApiProvider>,
  );
  return { records, changeViewState };
}
const base = { orgSlug: ctx.orgSlug, module: "Leads", plural: "Leads" };
const region = async (name: string | RegExp) => within(await screen.findByRole("region", { name }));
const listOf = (id: string) => `/crm/org-1/tab/Leads/custom-view/${id}/list`;
const nameLabel = /Enter Custom View Name/;
/** Presses Save and stays until the page has moved on: a later move would reach the next test. */
async function saveAndLeave(
  user: ReturnType<typeof userEvent.setup>,
  page: Awaited<ReturnType<typeof region>>,
) {
  navigation.push.mockClear();
  await user.click(page.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalled());
}

it("offers the columns by name and says what is missing", async () => {
  const user = userEvent.setup();
  show(<CustomViewPage {...base} mode="create" />);
  const page = await region("New Custom View");
  const names = within(page.getByRole("list", { name: "Available columns" }))
    .getAllByRole("listitem")
    .map((row) => row.textContent ?? "");
  expect(names.length).toBeGreaterThan(5);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  await user.click(page.getByRole("button", { name: "Save" }));
  expect(page.getByRole("alert").textContent).toBe("Enter a custom view name.");
});

it("saves conditions on related records and shows them again", async () => {
  const user = userEvent.setup();
  const { records } = show(<CustomViewPage {...base} mode="create" />);
  const page = await region("New Custom View");
  await user.type(page.getByLabelText(nameLabel), "Without notes");
  await user.click(page.getByRole("switch", { name: "Related Modules Criteria" }));
  await user.click(page.getByRole("button", { name: "+ Add related module" }));
  await user.click(page.getByRole("button", { name: "Save" }));
  // A block without a module is not finished.
  expect(page.getByRole("alert")).toBeTruthy();
  await user.selectOptions(page.getByLabelText("Related module 1"), "Notes");
  await user.selectOptions(page.getByLabelText("Presence 1"), "has none");
  await user.click(page.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalled());
  const saved = (await records.listViews("Leads")).find(({ name }) => name === "Without notes");
  expect(saved?.relatedModules).toEqual([{ module: "Notes", presence: "without", criteria: [] }]);
  cleanup();
  show(<CustomViewPage {...base} mode="edit" viewId={saved?.id} />, records);
  const again = await region(/Without notes/);
  expect((again.getByLabelText("Related module 1") as HTMLSelectElement).value).toBe("Notes");
  expect((again.getByLabelText("Presence 1") as HTMLSelectElement).value).toBe("without");
  // Turned off, the conditions are not used.
  await user.click(again.getByRole("switch", { name: "Related Modules Criteria" }));
  expect(again.queryByLabelText("Related module 1")).toBeNull();
  await saveAndLeave(user, again);
  await waitFor(async () =>
    expect((await records.getView("Leads", saved?.id ?? "")).relatedModules ?? []).toEqual([]),
  );
});

it("creates a view with a pattern, columns and sharing, then edits it", async () => {
  const user = userEvent.setup();
  const { records } = show(<CustomViewPage {...base} mode="create" />);
  const dialog = await region("New Custom View");
  const save = dialog.getByRole("button", { name: "Save" });
  await user.click(save);
  expect(dialog.getByRole("alert").textContent).toBe("Enter a custom view name.");
  await user.type(dialog.getByLabelText(/Enter Custom View Name/), "Istanbul leads");

  const add = async (number: number, field: string, value: string) => {
    await user.click(dialog.getByRole("button", { name: "+ Add condition" }));
    await user.selectOptions(dialog.getByLabelText(`Field ${number}`), field);
    if (value) await user.type(dialog.getByLabelText(`Value ${number}`), value);
  };
  await add(1, "City", "Istanbul");
  await add(2, "Company", "Istanbul");
  await add(3, "Annual_Revenue", "");
  await user.click(save);
  expect(dialog.getByRole("alert").textContent).toBe("Complete every condition, or remove it.");
  await user.type(dialog.getByLabelText("Value 3"), "1000");
  await user.tab();

  await user.click(dialog.getByRole("button", { name: "Change pattern" }));
  const pattern = dialog.getByLabelText("Criteria pattern");
  // Conditions and Save wait until the pattern is settled.
  expect(save.hasAttribute("disabled")).toBe(true);
  expect(dialog.getByRole("button", { name: "+ Add condition" }).hasAttribute("disabled")).toBe(
    true,
  );
  await user.clear(pattern);
  await user.type(pattern, "(1 or 2) and 4");
  await user.click(dialog.getByRole("button", { name: "Apply pattern" }));
  expect(dialog.getByText(/not in the list/)).toBeTruthy();
  await user.clear(pattern);
  await user.type(pattern, "(1 or 2) and 3");
  await user.click(dialog.getByRole("button", { name: "Apply pattern" }));

  const columns = within(dialog.getByRole("list", { name: "Selected columns" }));
  await user.click(columns.getAllByRole("button", { name: /^Remove column/ })[0] as HTMLElement);
  await user.click(
    within(dialog.getByRole("list", { name: "Available columns" })).getByRole("button", {
      name: "Address - City",
    }),
  );
  await user.click(columns.getByRole("button", { name: "Move Address - City up" }));
  await user.click(dialog.getByRole("radio", { name: "Selected users" }));
  const subjects = within(await screen.findByRole("dialog", { name: "Select Users" }));
  await user.click(subjects.getByRole("button", { name: "Cancel" }));
  await user.click(save);
  expect(dialog.getByRole("alert").textContent).toBe("Choose at least one user or role.");
  await user.click(dialog.getByRole("button", { name: "Select Users" }));
  const choice = within(await screen.findByRole("dialog", { name: "Select Users" }));
  await choice.findByRole("button", { name: "Barış" });
  await user.selectOptions(choice.getByLabelText("Users or roles"), "Roles");
  await user.click(choice.getByRole("button", { name: "Satış" }));
  await user.click(choice.getByRole("button", { name: "Done" }));
  expect(dialog.getByText("Satış")).toBeTruthy();
  await user.click(save);

  await waitFor(() => expect(navigation.push).toHaveBeenCalled());
  const stored = (await records.listViews("Leads")).find((view) => view.details);
  expect(stored).toMatchObject({
    name: "Istanbul leads",
    criteria: {
      groupOperator: "and",
      group: [
        {
          groupOperator: "or",
          group: [
            { field: "City", comparator: "equal", value: "Istanbul" },
            { field: "Company", comparator: "equal", value: "Istanbul" },
          ],
        },
        { field: "Annual_Revenue", comparator: "equal", value: 1000 },
      ],
    },
    sort: null,
    details: { sharing: { access: "selected", userIds: [], roleIds: ["sales"] } },
  });
  expect(stored?.columns.at(-2)).toBe("City");
  expect(navigation.push).toHaveBeenCalledWith(listOf(stored?.id ?? ""));
  cleanup();

  show(<CustomViewPage {...base} mode="edit" viewId={stored?.id} />, records);
  const edit = await region(/^Edit Custom View/);
  // A renamed view keeps its conditions, whatever their nesting.
  await user.click(edit.getByRole("button", { name: "Remove condition 1" }));
  await user.clear(edit.getByLabelText(/Enter Custom View Name/));
  await user.type(edit.getByLabelText(/Enter Custom View Name/), "All leads");
  await user.click(edit.getByRole("button", { name: "Save" }));
  expect((await edit.findByRole("alert")).textContent).toBe(
    "A view with this name already exists.",
  );
  await user.type(edit.getByLabelText(/Enter Custom View Name/), " in the state");
  await saveAndLeave(user, edit);
  await waitFor(async () =>
    expect(await records.getView("Leads", stored?.id ?? "")).toMatchObject({
      name: "All leads in the state",
      criteria: { groupOperator: "and", group: [{ field: "Company" }, { value: 1000 }] },
    }),
  );
});

it("copies a view with its conditions and its order", async () => {
  const user = userEvent.setup();
  const criteria = { field: "Company", comparator: "contains", value: "a" } as const;
  const sort = { field: "Company", order: "desc" } as const;
  const records = recordsOf();
  const { id } = await records.createView("Leads", {
    name: "Rich",
    columns: ["Company"],
    criteria,
    sort,
    sharing: own,
  });
  show(<CustomViewPage {...base} mode="clone" viewId={id} />, records);
  const page = await region("Clone Custom View");
  await user.click(page.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalled());
  const copy = (await records.listViews("Leads")).find((view) => view.name === "Rich (copy)");
  expect(copy).toMatchObject({ criteria, sort });
});

it("lets a person choose only the columns of a ready-made view, for themselves", async () => {
  const user = userEvent.setup();
  const { records, changeViewState } = show(
    <CustomViewPage {...base} mode="edit" viewId="my-leads" />,
  );
  const page = await region(/^Edit Custom View/);
  expect(page.getByLabelText(nameLabel)).toHaveProperty("disabled", true);
  expect(page.queryByRole("radio")).toBeNull();
  const chosen = within(page.getByRole("list", { name: "Selected columns" }));
  await user.click(chosen.getAllByRole("button", { name: /^Remove column/ })[0] as HTMLElement);
  await user.click(page.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith(listOf("my-leads")));
  const all = (await records.getView("Leads", "my-leads")).columns;
  const kept = changeViewState.mock.calls[0]?.[2].settings?.columns ?? [];
  expect(changeViewState).toHaveBeenCalledExactlyOnceWith("Leads", "my-leads", {
    settings: { columns: kept },
  });
  expect(kept).toHaveLength(all.length - 1);
});

it("lets an administrator lock a ready-made view and shuts its page to the others", async () => {
  const user = userEvent.setup();
  const service = createClientRecordService(recordsOf(), {
    listUsers: async () => [],
    changeViewState: async () => {},
    lockReadyView: vi.fn(async () => {}),
  });
  const page = (binds?: boolean) =>
    render(
      <ApiProvider
        orgSlug={ctx.orgSlug}
        service={{
          ...service,
          getView: async (...args) => ({
            ...(await service.getView(...args)),
            ...(binds === undefined ? {} : { readyLock: { binds } }),
          }),
        }}
      >
        <CustomViewPage {...base} mode="edit" viewId="my-leads" />
      </ApiProvider>,
    );
  page();
  const lock = async () => screen.findByRole("switch", { name: /Lock this View/ });
  expect(await lock()).toHaveProperty("checked", false);
  await user.click(await lock());
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith(listOf("my-leads")));
  expect(service.lockReadyView).toHaveBeenCalledExactlyOnceWith("Leads", "my-leads", true);
  cleanup();
  page(false);
  expect(await lock()).toHaveProperty("checked", true);
  cleanup();
  page(true);
  await waitFor(() => expect(screen.getAllByText(/access|permission/i).length).toBeGreaterThan(0));
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("offers the lock only for a shared view and forgets it with another choice", async () => {
  const user = userEvent.setup();
  const { records } = show(<CustomViewPage {...base} mode="create" />);
  const page = await region("New Custom View");
  const lock = () => page.queryByRole("switch", { name: /Lock this View/ });
  expect(lock()).toBeNull();
  await user.type(page.getByLabelText(nameLabel), "Fixed");
  await user.click(page.getByRole("radio", { name: "Everyone" }));
  await user.click(lock() as HTMLElement);
  await user.click(page.getByRole("radio", { name: "Only me" }));
  expect(lock()).toBeNull();
  await user.click(page.getByRole("radio", { name: "Everyone" }));
  expect(lock()).toHaveProperty("checked", false);
  await user.click(lock() as HTMLElement);
  await user.click(page.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalled());
  const saved = (await records.listViews("Leads")).find(({ name }) => name === "Fixed");
  expect(saved?.details?.locked).toBe(true);
});

it("asks before changes are thrown away and leaves at once without any", async () => {
  const user = userEvent.setup();
  show(<CustomViewPage {...base} mode="create" />);
  const page = await region("New Custom View");
  await user.click(page.getByRole("button", { name: "Cancel" }));
  expect(navigation.push).toHaveBeenCalledTimes(1);
  await user.type(page.getByLabelText(nameLabel), "Half");
  await user.click(page.getByRole("button", { name: "Back" }));
  const question = within(await screen.findByRole("alertdialog", { name: "Discard changes?" }));
  await user.click(question.getByRole("button", { name: "No" }));
  expect(navigation.push).toHaveBeenCalledTimes(1);
  expect(page.getByLabelText(nameLabel)).toHaveProperty("value", "Half");
});

it("lets the owner change a view that filters by a field they may no longer read", async () => {
  const user = userEvent.setup();
  const owner = recordsOf("rep");
  const criteria = { field: "Annual_Revenue", comparator: "greater_than", value: 10 } as const;
  const { id } = await owner.createView("Leads", {
    name: "Rich",
    columns: ["Full_Name"],
    criteria,
    sort: null,
    sharing: own,
  });
  show(<CustomViewPage {...base} mode="edit" viewId={id} />, recordsOf("rep", ["Annual_Revenue"]));
  const page = await region(/^Edit Custom View/);
  expect(page.getByText(/a field you are not allowed to see/)).toBeTruthy();
  expect(page.queryByText(/Annual Revenue/)).toBeNull();
  await user.type(page.getByLabelText(nameLabel), " ones");
  await saveAndLeave(user, page);
  await waitFor(async () =>
    expect(await owner.getView("Leads", id)).toMatchObject({ name: "Rich ones", criteria }),
  );
});

it("does not open the editor on a shared view of somebody else", async () => {
  const { id } = await recordsOf("rep").createView("Leads", {
    name: "Theirs",
    columns: ["Full_Name"],
    criteria: null,
    sort: null,
    sharing: { access: "everyone", userIds: [], roleIds: [] },
  });
  show(<CustomViewPage {...base} mode="edit" viewId={id} />, recordsOf("other"));
  expect(await screen.findByTestId("access-denied")).toBeTruthy();
});

it("lists the views in their groups, searches them and deletes only one's own", async () => {
  const user = userEvent.setup();
  const records = recordsOf();
  for (const name of ["First", "Second"])
    await records.createView("Leads", {
      name,
      columns: ["Company"],
      criteria: null,
      sort: null,
      sharing: own,
    });
  const { changeViewState } = show(<ManageViewsPage {...base} mayManage />, records);
  const page = await region("Manage Custom View");
  expect(page.getAllByRole("rowheader").map((heading) => heading.textContent)).toEqual([
    "Created By Me",
    "Public Views",
  ]);
  expect(page.getByRole("checkbox", { name: "Select All Leads" })).toHaveProperty("disabled", true);
  expect(page.getByRole("link", { name: "First" }).getAttribute("href")).toMatch(
    /\/custom-views\/.+\/edit$/,
  );
  await user.click(page.getByRole("checkbox", { name: "Opens by default: My Leads" }));
  expect(changeViewState).toHaveBeenCalledWith("Leads", "my-leads", { isDefault: true });
  await user.selectOptions(page.getByLabelText("Category"), "Public Views");
  expect(page.queryByRole("link", { name: "First" })).toBeNull();
  await user.selectOptions(page.getByLabelText("Category"), "All Custom Views");
  await user.type(page.getByRole("searchbox"), "second");
  expect(page.getAllByRole("link")).toHaveLength(1);
  await user.clear(page.getByRole("searchbox"));
  await user.click(page.getByRole("checkbox", { name: "Select First" }));
  await user.click(page.getByRole("checkbox", { name: "Select Second" }));
  await user.click(page.getByRole("button", { name: "Delete" }));
  const confirm = within(await screen.findByRole("alertdialog"));
  await user.click(confirm.getByRole("button", { name: "Delete View" }));
  await waitFor(() => expect(page.queryByRole("link", { name: "First" })).toBeNull());
  expect((await records.listViews("Leads")).filter((view) => view.details)).toEqual([]);
});

it("gives no way to change views without the right to", async () => {
  const permissions = { tools: { manageViews: false } } as unknown as ClientPermissions;
  show(
    <PermissionsProvider permissions={permissions}>
      <ManageViewsPage {...base} mayManage={false} />
    </PermissionsProvider>,
  );
  const page = await region("Manage Custom View");
  expect(page.queryByRole("button", { name: "Create Custom View" })).toBeNull();
});

it("starts a new view from the default one when none has been opened by name yet", async () => {
  const { records } = show(<CustomViewPage {...base} mode="create" />);
  const page = await region("New Custom View");
  const standard = (await records.listViews("Leads")).find(({ isDefault }) => isDefault);
  const chosen = within(page.getByRole("list", { name: "Selected columns" }));
  expect(standard?.columns.length).toBeGreaterThan(1);
  expect(chosen.getAllByRole("listitem")).toHaveLength(standard?.columns.length ?? 0);
});
