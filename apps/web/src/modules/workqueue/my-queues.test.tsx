import type { WorkQueueView } from "@crm/core/work-queues/types";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { taskField } from "@/modules/tasks/test-metadata";
import { render } from "@/test/render";
import type { MadeQueueData } from "./made-queues";
import { Workqueue, type WorkqueueLayout } from "./workqueue";

const refresh = vi.fn();
const replace = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace, push }) }));

const A = { id: "queue-a", name: "Suppliers", module: "Vendors", viewId: "all-vendors" };
const B = { id: "queue-b", name: "Price lists", module: "Price_Books", viewId: "all-books" };
const C = { id: "queue-c", name: "Late suppliers", module: "Vendors", viewId: "late" };
const only = { access: "only_me", userIds: [], roleIds: [] } as const;
const home: WorkQueueView = {
  id: "home",
  name: "",
  sharing: only,
  queues: [],
  revision: 0,
  createdBy: "user",
  editable: true,
};
const team: WorkQueueView = {
  ...home,
  id: "team",
  name: "Team queues",
  queues: [A, B, C],
  revision: 3,
};
const loaded: MadeQueueData = {
  id: A.id,
  count: 7,
  columns: [taskField("Vendor_Name", { label: "Vendor Name" })],
  result: {
    records: [{ id: "v1", fields: { Vendor_Name: "Synthetic vendor" } }],
    page: 1,
    perPage: 10,
    moreRecords: true,
    sort: { field: "Vendor_Name", order: "asc" },
  },
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}
let calls: Call[] = [];
let answer: (call: Call) => unknown;
const written = () => calls.filter((call) => call.method !== "GET");

beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  answer = ({ path, method, body }) => {
    if (path.endsWith("/counts")) return { data: { [A.id]: 1, [B.id]: 4, [C.id]: null } };
    if (method === "POST" || path.endsWith("/team"))
      return { data: { view: { ...team, id: "new", ...(body as object) }, narrower: [] } };
    return undefined;
  };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const call = {
      method: init?.method ?? "GET",
      path: new URL(String(url), "http://localhost").pathname,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const value = answer(call);
    return value === undefined ? new Response(null, { status: 204 }) : Response.json(value);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(
  layout: Partial<WorkqueueLayout> = {},
  props: Partial<ComponentProps<typeof Workqueue>> = {},
  language: "en" | "tr" = "en",
) {
  return render(
    <LanguageProvider language={language}>
      <ApiProvider orgSlug="test">
        <Workqueue
          orgSlug="test"
          user={{ id: "user", name: "Test User", role: "Member" }}
          queues={[]}
          page={1}
          queue={A.id}
          made={loaded}
          ownerNames={{ user: "Test User", boss: "The Boss" }}
          layout={{
            view: team,
            views: [home, team],
            preferences: { hiddenViews: [], hiddenQueues: [], layout: "category" },
            ...layout,
          }}
          {...props}
        />
      </ApiProvider>
    </LanguageProvider>,
  );
}
const rail = () => screen.getByRole("complementary");

it("groups own queues by module and reads their counts apart from the page", async () => {
  mount();
  expect(screen.getByRole("region", { name: "Suppliers queue" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Synthetic vendor" }).getAttribute("href")).toBe(
    "/crm/test/tab/Vendors/v1",
  );
  expect(await within(rail()).findByRole("button", { name: "Price lists 4" })).toBeTruthy();
  // The opened queue shows the count that came with its rows.
  expect(within(rail()).getByRole("button", { name: "Suppliers 7" })).toBeTruthy();
  expect(within(rail()).getByRole("button", { name: /^Late suppliers.*/ }).textContent).toContain(
    "–",
  );
  expect(
    within(rail())
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent),
  ).toEqual(["Vendors", "Price Books"]);
  expect(written()).toEqual([]);
});

it("remembers the chosen queue and keeps the queue view in the address", async () => {
  mount();
  await userEvent.click(within(rail()).getByRole("button", { name: /^Price lists/ }));
  expect(window.location.search).toBe("?view=team&queue=queue-b");
  expect(refresh).toHaveBeenCalledOnce();
  expect(written()).toEqual([
    {
      method: "PUT",
      path: "/crm/v2.2/work_queues/preferences",
      body: { currentView: "team", currentQueue: "queue-b" },
    },
  ]);
});

it("sorts by a column and keeps the order on the next page", async () => {
  const { unmount } = mount();
  const header = screen.getByRole("columnheader", { name: /^Vendor Name/ });
  expect(header.getAttribute("aria-sort")).toBe("ascending");
  await userEvent.click(within(header).getByRole("button", { name: "Vendor Name" }));
  expect(replace).toHaveBeenLastCalledWith(
    "/crm/test/workqueue?view=team&queue=queue-a&sort=-Vendor_Name",
    { scroll: false },
  );
  unmount();
  mount({}, { sort: { field: "Vendor_Name", order: "desc" } });
  expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe(
    "/crm/test/workqueue?view=team&queue=queue-a&sort=-Vendor_Name&page=2",
  );
});

it("says why a queue or a queue view cannot be opened", () => {
  const first = mount({}, { made: { id: A.id, problem: "view" } });
  expect(screen.getByRole("alert").textContent).toContain("list view");
  expect(screen.queryByRole("table")).toBeNull();
  first.unmount();
  const second = mount({}, { made: { id: A.id, problem: "module" } });
  expect(screen.getByRole("alert")).toBeTruthy();
  second.unmount();
  const third = mount({}, { made: { id: A.id, problem: "field" } });
  expect(screen.getByRole("alert").textContent).toContain("field");
  third.unmount();
  mount({ view: home, missing: "view" }, { queue: "tasks", made: undefined });
  expect(screen.getByText(/^The queue view was deleted/)).toBeTruthy();
});

it("moves, hides and deletes queues in one save", async () => {
  mount({
    preferences: {
      hiddenViews: [],
      hiddenQueues: ["home/leads", "team/queue-c"],
      layout: "category",
    },
  });
  expect(within(rail()).queryByRole("button", { name: /^Late suppliers/ })).toBeNull();
  await userEvent.click(within(rail()).getByRole("button", { name: "Customize queue" }));
  const dialog = screen.getByRole("dialog", { name: /Team queues/ });
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Show Late suppliers" }));
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Show Suppliers" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Move Late suppliers up" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete Price lists" }));
  expect(written()).toEqual([]);
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(written()).toEqual([
    {
      method: "PUT",
      path: "/crm/v2.2/work_queues/team",
      body: { name: "Team queues", sharing: only, queues: [C, A], revision: 3 },
    },
    {
      method: "PUT",
      path: "/crm/v2.2/work_queues/preferences",
      body: { hiddenQueues: ["home/leads", "team/queue-a"] },
    },
  ]);
  expect(refresh).toHaveBeenCalledOnce();
});

it("lets the reader of a shared queue view hide queues, not change them", async () => {
  mount({ view: { ...team, editable: false, createdBy: "boss" } });
  expect(within(rail()).getByText(/The Boss/)).toBeTruthy();
  expect(within(rail()).queryByRole("button", { name: /^Add / })).toBeNull();
  await userEvent.click(within(rail()).getByRole("button", { name: "Customize queue" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByRole("button", { name: /^(Move|Edit|Delete)/ })).toBeNull();
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Show Suppliers" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(written()).toHaveLength(1));
  expect(written()[0]?.path).toBe("/crm/v2.2/work_queues/preferences");
});

function mountWithService() {
  const service = {
    listViewSummaries: async () => [
      { id: "all-vendors", name: "All Vendors", systemDefined: true },
      { id: "mine", name: "Slow payers", systemDefined: false },
    ],
    getModule: async () => ({
      apiName: "Vendors",
      fields: [
        taskField("Vendor_Name", { label: "Vendor Name" }),
        taskField("Created_Time", { label: "Created Time", dataType: "datetime" }),
        taskField("Birthday", { label: "Birthday", dataType: "date" }),
      ],
    }),
    listUsers: async () => [{ userId: "boss", name: "The Boss" }],
  } as unknown as ComponentProps<typeof ApiProvider>["service"];
  render(
    <ApiProvider orgSlug="test" {...(service ? { service } : {})}>
      <Workqueue
        orgSlug="test"
        user={{ id: "user", name: "Test User", role: "Member" }}
        queues={[]}
        page={1}
        queue={A.id}
        made={loaded}
        layout={{
          view: team,
          views: [home, team],
          preferences: { hiddenViews: [], hiddenQueues: [], layout: "category" },
        }}
      />
    </ApiProvider>,
  );
}
const added = () => {
  const { body } = written()[0] as { body: WorkQueueView };
  return body.queues.slice(3);
};

it("adds a queue named like its list view and opens it", async () => {
  mountWithService();
  await userEvent.click(within(rail()).getByRole("button", { name: "Add Vendors queue" }));
  const dialog = screen.getByRole("dialog", { name: "Create New Queue" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(within(dialog).getByRole("alert")).toBeTruthy();
  await within(dialog).findByRole("option", { name: "Slow payers" });
  await userEvent.selectOptions(
    within(dialog).getByRole("combobox", { name: "Custom View" }),
    "mine",
  );
  expect(within(dialog).getByLabelText<HTMLInputElement>(/Queue name/).value).toBe("Slow payers");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const [queue, ...rest] = added();
  expect(rest).toEqual([]);
  expect(queue).toEqual({
    id: expect.any(String),
    name: "Slow payers",
    module: "Vendors",
    viewId: "mine",
    owner: "me",
  });
  expect(window.location.search).toBe(`?view=team&queue=${queue && "id" in queue ? queue.id : ""}`);
  expect(refresh).toHaveBeenCalled();
});

it("adds a queue about a date field for the records of one user", async () => {
  mountWithService();
  await userEvent.click(within(rail()).getByRole("button", { name: "Add Vendors queue" }));
  const dialog = screen.getByRole("dialog", { name: "Create New Queue" });
  const choose = (name: string, value: string) =>
    userEvent.selectOptions(within(dialog).getByRole("combobox", { name }), value);
  await userEvent.click(within(dialog).getByRole("radio", { name: "Date Field" }));
  await within(dialog).findByRole("option", { name: "Birthday" });
  await choose("Date Field", "Created_Time");
  await choose("Unit", "hours");
  // A date has no hours.
  await choose("Date Field", "Birthday");
  expect(within(dialog).queryByRole("option", { name: "Hours" })).toBeNull();
  await choose("Condition", "due_in");
  await userEvent.clear(within(dialog).getByRole("textbox", { name: "Number" }));
  await userEvent.type(within(dialog).getByRole("textbox", { name: /Queue name/ }), "Birthdays");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(within(dialog).getByRole("alert").textContent).toContain("999");
  await userEvent.type(within(dialog).getByRole("textbox", { name: "Number" }), "14");
  await userEvent.click(within(dialog).getByRole("radio", { name: "Selected User" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(within(dialog).getByRole("alert").textContent).toBe("Choose a user.");
  await choose("Selected User", "boss");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(added()).toEqual([
    {
      id: expect.any(String),
      name: "Birthdays",
      module: "Vendors",
      date: { field: "Birthday", comparator: "due_in", count: 14, unit: "days" },
      owner: { userId: "boss" },
    },
  ]);
});

it("adds a queue with its own criteria for everybody's records", async () => {
  mountWithService();
  await userEvent.click(within(rail()).getByRole("button", { name: "Add Vendors queue" }));
  const dialog = screen.getByRole("dialog", { name: "Create New Queue" });
  await userEvent.click(within(dialog).getByRole("radio", { name: "Criteria" }));
  await userEvent.type(within(dialog).getByRole("textbox", { name: /Queue name/ }), "Named");
  await userEvent.click(within(dialog).getByRole("radio", { name: "All Users" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(within(dialog).getByRole("alert").textContent).toContain("condition");
  await userEvent.click(within(dialog).getByRole("button", { name: /Add/ }));
  await userEvent.selectOptions(
    within(dialog).getByRole("combobox", { name: /Field/ }),
    "Vendor_Name",
  );
  await userEvent.selectOptions(
    within(dialog).getByRole("combobox", { name: /Operator/ }),
    "is_not_empty",
  );
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(added()).toEqual([
    {
      id: expect.any(String),
      name: "Named",
      module: "Vendors",
      criteria: { field: "Vendor_Name", comparator: "is_not_empty", value: null },
    },
  ]);
});

it("offers suggested queues, each one once", async () => {
  mount({
    view: {
      ...team,
      queues: [
        {
          id: "queue-d",
          name: "Tasks",
          owner: "me",
          viewId: "my-open-tasks",
          module: "Tasks",
        },
      ],
    },
  });
  await userEvent.click(within(rail()).getByRole("button", { name: "Add queue" }));
  await userEvent.click(screen.getByRole("button", { name: "Suggested Queues" }));
  const dialog = screen.getByRole("dialog", { name: "Suggested Queues" });
  expect(within(dialog).getByText("Total Queues 8")).toBeTruthy();
  const add = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Add to Queue" });
  expect(add.disabled).toBe(true);
  expect(
    within(dialog).getByRole<HTMLInputElement>("checkbox", { name: "My Tasks" }).disabled,
  ).toBe(true);
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Deals closing next week" }));
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "My Scheduled Calls" }));
  await userEvent.click(add);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const { body } = written()[0] as { body: WorkQueueView };
  expect(body.queues.slice(1)).toMatchObject([
    { name: "Deals closing next week", module: "Deals", owner: "me" },
    { name: "My Scheduled Calls", module: "Calls", viewId: "my-scheduled-calls", owner: "me" },
  ]);
});

it("shows the queues as one list once the reader chose so", async () => {
  const first = mount();
  await userEvent.click(within(rail()).getByRole("button", { name: "Customize queue" }));
  const dialog = screen.getByRole("dialog");
  const saveButton = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save" });
  expect(saveButton.disabled).toBe(true);
  // A group is dragged as a whole.
  const groups = within(dialog).getAllByRole("region");
  const dataTransfer = {};
  fireEvent.dragStart(groups[1] as HTMLElement, { dataTransfer });
  fireEvent.dragOver(groups[0] as HTMLElement, { dataTransfer });
  fireEvent.drop(groups[0] as HTMLElement, { dataTransfer });
  expect(saveButton.disabled).toBe(false);
  await userEvent.click(within(dialog).getByRole("radio", { name: "List" }));
  // In the list a queue passes those of other modules.
  await userEvent.click(within(dialog).getByRole("button", { name: "Move Price lists down" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Move Price lists down" }));
  await userEvent.click(saveButton);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(written()).toMatchObject([
    { path: "/crm/v2.2/work_queues/team", body: { queues: [A, C, B] } },
    { path: "/crm/v2.2/work_queues/preferences", body: { hiddenQueues: [], layout: "list" } },
  ]);
  first.unmount();
  mount({ preferences: { hiddenViews: [], hiddenQueues: [], layout: "list" } });
  expect(within(rail()).queryAllByRole("heading", { level: 3 })).toEqual([]);
  expect(within(rail()).getByRole("button", { name: /^Price lists/ })).toBeTruthy();
});

it("makes, hides and deletes queue views", async () => {
  mount();
  const openMenu = async (item: string) => {
    await userEvent.click(within(rail()).getByRole("button", { name: /Team queues/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: item }));
  };
  await openMenu("New queue view");
  let dialog = screen.getByRole("dialog", { name: "New queue view" });
  await userEvent.type(within(dialog).getByRole("textbox"), "Mornings");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(written()[0]).toMatchObject({
    method: "POST",
    path: "/crm/v2.2/work_queues",
    body: { name: "Mornings", queues: [], sharing: only },
  });
  await openMenu("Manage queue views");
  dialog = screen.getByRole("dialog", { name: "Manage queue views" });
  const shown = within(dialog).getByRole<HTMLInputElement>("checkbox", {
    name: "Show My Workqueue",
  });
  expect(shown.checked && shown.disabled).toBe(true);
  expect(within(dialog).queryByRole("button", { name: "Delete My Workqueue" })).toBeNull();
  await userEvent.click(within(dialog).getByRole("button", { name: "Move Team queues up" }));
  await waitFor(() => expect(written().at(-1)?.body).toEqual({ viewOrder: ["team", "home"] }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete Team queues" }));
  const confirm = screen.getByRole("alertdialog");
  await userEvent.click(within(confirm).getByRole("button", { name: /Delete/ }));
  await waitFor(() => expect(written().some((call) => call.method === "DELETE")).toBe(true));
  await waitFor(() => expect(window.location.search).toBe("?queue=tasks"));
});

it("speaks Turkish", () => {
  mount({ missing: "queue" }, { made: { id: A.id, problem: "view" } }, "tr");
  expect(screen.getByRole("alert").textContent).toMatch(/liste görünümü/i);
  expect(within(rail()).getByRole("button", { name: "Kuyruk ekle" })).toBeTruthy();
});

it("reorders sections and queues in the left rail by drag and keyboard and persists per user", async () => {
  answer = ({ path, method, body }) => {
    if (path.endsWith("/counts")) return { data: { [A.id]: 1, [B.id]: 4, [C.id]: 2 } };
    if (method === "PUT" && path.endsWith("/team")) {
      const payload = body as { queues: WorkQueueView["queues"]; revision: number };
      return {
        data: {
          view: { ...team, queues: payload.queues, revision: payload.revision + 1 },
          narrower: [],
        },
      };
    }
    return undefined;
  };
  mount();
  const headings = () =>
    within(rail())
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
  expect(headings()).toEqual(["Vendors", "Price Books"]);

  // Drag the Price Books section onto the Vendors section.
  const sections = [...rail().querySelectorAll("section.workqueue-section")];
  fireEvent.dragStart(sections[1] as Element, { dataTransfer: { effectAllowed: "move" } });
  fireEvent.dragOver(sections[0] as Element);
  fireEvent.drop(sections[0] as Element);
  expect(headings()).toEqual(["Price Books", "Vendors"]);
  await waitFor(() =>
    expect(written()).toContainEqual({
      method: "PUT",
      path: "/crm/v2.2/work_queues/team",
      body: { name: "Team queues", sharing: only, queues: [B, A, C], revision: 3 },
    }),
  );

  // Move Late suppliers up via keyboard ArrowUp on its grip handle.
  const grip = within(rail()).getByRole("button", {
    name: "Move Late suppliers: up and down arrow keys",
  });
  grip.focus();
  fireEvent.keyDown(grip, { key: "ArrowUp" });
  expect(document.activeElement).toBe(grip);
  await waitFor(() =>
    expect(written().at(-1)).toEqual({
      method: "PUT",
      path: "/crm/v2.2/work_queues/team",
      body: { name: "Team queues", sharing: only, queues: [B, C, A], revision: 4 },
    }),
  );
});

it("keeps personal rail order per user in browser storage for shared read-only views", () => {
  localStorage.clear();
  resetPreferenceStoreForTests();
  const shared = { ...team, editable: false, createdBy: "boss" };
  const renderShared = () =>
    render(
      <PreferenceProvider orgSlug="test" userId="reader-1">
        <ApiProvider orgSlug="test">
          <Workqueue
            orgSlug="test"
            user={{ id: "reader-1", name: "Reader", role: "Member" }}
            queues={[]}
            page={1}
            queue={A.id}
            made={loaded}
            layout={{
              view: shared,
              views: [home, shared],
              preferences: { hiddenViews: [], hiddenQueues: [], layout: "category" },
            }}
          />
        </ApiProvider>
      </PreferenceProvider>,
    );
  const first = renderShared();
  const grip = within(rail()).getByRole("button", {
    name: "Move Price Books: up and down arrow keys",
  });
  fireEvent.keyDown(grip, { key: "ArrowUp" });
  expect(
    within(rail())
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent),
  ).toEqual(["Price Books", "Vendors"]);
  // Shared view is never written to on the server.
  expect(written()).toEqual([]);

  first.unmount();
  resetPreferenceStoreForTests();
  renderShared();
  expect(
    within(rail())
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent),
  ).toEqual(["Price Books", "Vendors"]);
});
