import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { taskField } from "@/modules/tasks/test-metadata";
import { describedBy } from "@/test/dom";
import { render } from "@/test/render";
import { type QueueData, queueDefinitions } from "./queues";
import { overdueLabel, Workqueue } from "./workqueue";

const refresh = vi.fn();
const replace = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace, push }) }));
const queues: QueueData[] = queueDefinitions.map((queue) => ({
  id: queue.id,
  count: queue.id === "tasks" ? 1 : 0,
  columns: [taskField(queue.linkField, { label: queue.linkField })],
  result: {
    records:
      queue.id === "tasks" ? [{ id: "task-test", fields: { Subject: "Synthetic task" } }] : [],
    page: 1,
    perPage: 10,
    moreRecords: false,
    sort: { field: "id", order: "asc" },
  },
}));
const dismissed = vi.fn(async () => {});
function mount(page = 1, showWelcome = false) {
  return render(
    <Workqueue
      orgSlug="test"
      user={{ id: "user", name: "Test User", role: "Member" }}
      queues={queues}
      page={page}
      showWelcome={showWelcome}
      onWelcomeDismissed={dismissed}
    />,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
});
it("dismisses the welcome for good and switches queues without a write", async () => {
  const user = userEvent.setup();
  const view = mount(1, true);
  const dialog = await screen.findByRole("dialog", {
    name: "Workqueue - Stay on top of your day",
  });
  expect(dialog).toBeTruthy();
  const getStarted = screen.getByRole("button", { name: "Get Started" });
  expect(document.activeElement).toBe(getStarted);
  await user.click(getStarted);
  expect(dismissed).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
  const tasksButton = screen.getByRole("button", { name: "Tasks 1" });
  expect(document.activeElement).toBe(tasksButton);
  const rail = screen.getByRole("complementary", { name: "Workqueue queues" });
  for (const section of [
    "My Open Activity",
    "My Jobs",
    "My Workqueue",
    "Leads",
    "Contacts",
    "Deals",
    "Campaigns",
  ])
    expect(within(rail).getByRole("heading", { name: section })).toBeTruthy();
  expect(within(rail).getByRole("button", { name: "Tasks 1" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(
    within(rail).getByRole("button", { name: "Meetings 0" }).getAttribute("aria-pressed"),
  ).toBe("false");
  expect(screen.getByRole("link", { name: "Synthetic task" }).getAttribute("href")).toBe(
    "/crm/test/tab/Tasks/task-test",
  );
  await user.click(within(rail).getByRole("button", { name: "My Deals 0" }));
  expect(screen.getByRole("region", { name: "My Deals queue" })).toBeTruthy();
  // The address follows at once, without waiting for the server.
  expect(window.location.pathname + window.location.search).toBe("/crm/test/workqueue?queue=deals");
  expect(replace).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Refresh queue" }));
  expect(refresh).toHaveBeenCalledOnce();
  for (const name of ["Apply Filter", "View Settings", "Help"]) {
    const btn = screen.getByRole("button", { name });
    expect(describedBy(btn)).toBe("This action is unavailable.");
    expect(document.getElementById(btn.getAttribute("aria-describedby") ?? "")?.hidden).toBe(true);
    await user.click(btn);
  }
  expect(refresh).toHaveBeenCalledOnce();
  view.unmount();
  mount();
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("offers the choice of users only to people others report to", async () => {
  const props = {
    orgSlug: "test",
    user: { id: "user", name: "Test User", role: "Member" },
    queues,
    page: 1,
  };
  const view = render(<Workqueue {...props} />);
  expect(screen.queryByRole("button", { name: "Select users" })).toBeNull();
  expect(screen.queryByText("Test User")).toBeNull();
  view.rerender(<Workqueue {...props} managesUsers />);
  expect(screen.getByText("Test User")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Select users" }));
  expect(screen.getByRole("status").textContent).toBe("User selection is unavailable.");
});
it("resets paging and changes the address before the rows of the new queue are read", async () => {
  mount(2);
  await userEvent.click(screen.getByRole("button", { name: "My Deals 0" }));
  expect(window.location.pathname + window.location.search).toBe("/crm/test/workqueue?queue=deals");
  expect(refresh).toHaveBeenCalledOnce();
});
it("opens the queue named by the address", () => {
  render(
    <Workqueue
      orgSlug="test"
      user={{ id: "user", name: "Test User", role: "Member" }}
      queues={queues}
      page={1}
      queue="calls"
    />,
  );
  expect(screen.getByRole("button", { name: "Calls 0" }).getAttribute("aria-pressed")).toBe("true");
});

afterEach(cleanup);

it("keeps test controls out of the product and shows the observed task columns", () => {
  mount();
  expect(screen.queryByText("Preview data")).toBeNull();
  expect(screen.queryByRole("button", { name: /Synthetic/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Activity period: Today & Overdue" })).toBeTruthy();
  const rail = screen.getByRole("complementary", { name: "Workqueue queues" });
  for (const button of rail.querySelectorAll(".workqueue-row")) {
    expect(button.querySelector("svg")).toBeTruthy();
    expect(button.querySelector(".workqueue-count")).toBeTruthy();
  }
});

it("renders overdue task dates in red and shows the Related To and Contact Name columns", () => {
  const populated = queues.map((queue) =>
    queue.id === "tasks"
      ? {
          ...queue,
          columns: [
            taskField("Subject"),
            taskField("Due_Date", { label: "Due Date", dataType: "date" }),
            taskField("Status"),
            taskField("Priority"),
            taskField("What_Id", { label: "Related To" }),
            taskField("Who_Id", { label: "Contact Name" }),
          ],
          result: {
            ...queue.result,
            records: [
              {
                id: "overdue",
                fields: {
                  Subject: "Past due task",
                  Due_Date: "2000-01-01",
                  Status: "Not Started",
                  Priority: "High",
                },
              },
            ],
          },
        }
      : queue,
  );
  render(
    <Workqueue
      orgSlug="test"
      user={{ id: "user", name: "Test User", role: "Member" }}
      queues={populated}
      page={1}
    />,
  );
  expect(screen.getByText(/^Late by \d+ days$/).className).toBe("text-danger");
  expect(screen.getByRole("columnheader", { name: "Priority" })).toBeTruthy();
  // A3-15 / home-workqueue spec: the Tasks queue shows both lookups of its view.
  expect(screen.getByRole("columnheader", { name: "Related To" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Contact Name" })).toBeTruthy();
});

it("reads a queue only when it is chosen and counts every queue on its own", async () => {
  const user = userEvent.setup();
  const tasksOnly = queues.filter((queue) => queue.id === "tasks");
  render(
    <Workqueue
      orgSlug="test"
      user={{ id: "user", name: "Test User", role: "Member" }}
      queues={tasksOnly}
      counts={{ tasks: 1, deals: 7, campaigns: null }}
      page={1}
    />,
  );
  expect(screen.getByRole("button", { name: "My Deals 7" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "My Active Campaigns 0" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "My Deals 7" }));
  expect(window.location.pathname + window.location.search).toBe("/crm/test/workqueue?queue=deals");
  expect(refresh).toHaveBeenCalledOnce();
  // The tasks rows never stand under the new heading while the deals load.
  expect(screen.queryByText("Synthetic task")).toBeNull();
});

it("formats overdue dates as calendar-day lateness", () => {
  const today = "2026-10-24";
  expect(overdueLabel("2026-10-23", today)).toBe("Late by 1 day");
  expect(overdueLabel("2026-10-21", today)).toBe("Late by 3 days");
  expect(overdueLabel("2026-10-24", today)).toBeNull();
  expect(overdueLabel("2026-10-25", today)).toBeNull();
  expect(overdueLabel(null, today)).toBeNull();
  expect(overdueLabel("invalid", today)).toBeNull();
});

it("activates queue buttons via keyboard Enter and Space", async () => {
  const user = userEvent.setup();
  mount();
  const meetingsBtn = screen.getByRole("button", { name: "Meetings 0" });
  meetingsBtn.focus();
  expect(document.activeElement).toBe(meetingsBtn);
  await user.keyboard("{Enter}");
  expect(screen.getByRole("region", { name: "Meetings queue" })).toBeTruthy();
  expect(meetingsBtn.getAttribute("aria-pressed")).toBe("true");

  const callsBtn = screen.getByRole("button", { name: "Calls 0" });
  callsBtn.focus();
  await user.keyboard(" ");
  expect(screen.getByRole("region", { name: "Calls queue" })).toBeTruthy();
  expect(callsBtn.getAttribute("aria-pressed")).toBe("true");
  expect(meetingsBtn.getAttribute("aria-pressed")).toBe("false");
});

it("shows all observed period choices with Today & Overdue checked, without changing queue data", async () => {
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("button", { name: "Activity period: Today & Overdue" }));
  const options = screen.getAllByRole("menuitemradio");
  expect(options.map((option) => option.textContent)).toEqual([
    "Today & Overdue",
    "Today",
    "Tomorrow",
    "Overdue",
    "This Week",
    "Next Week",
    "This Month",
    "Next Month",
    "On a Specific Date",
  ]);
  expect(options[0]?.getAttribute("aria-checked")).toBe("true");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Activity period: Today & Overdue" })).toBeDefined();
  expect(replace).not.toHaveBeenCalled();
});

it("translates all nine period choices into Turkish and keeps the observed default", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <Workqueue
        orgSlug="test"
        user={{ id: "user", name: "Test User", role: "Member" }}
        queues={queues}
        page={1}
      />
    </LanguageProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Etkinlik dönemi: Bugün & Geciken" }));
  const options = screen.getAllByRole("menuitemradio");
  expect(options.map((option) => option.textContent)).toEqual([
    "Bugün & Geciken",
    "Bugün",
    "Yarın",
    "Geciken",
    "Bu Hafta",
    "Gelecek Hafta",
    "Bu Ay",
    "Önümüzdeki Ay",
    "Belirli Bir Tarihte",
  ]);
  expect(options[0]?.getAttribute("aria-checked")).toBe("true");
  await user.click(screen.getByRole("menuitemradio", { name: "Yarın" }));
  expect(push).toHaveBeenCalledWith("/crm/test/workqueue?queue=tasks&period=tomorrow", {
    scroll: false,
  });
});

it("names the chosen period, keeps it in queue and page links, and picks a specific date", async () => {
  const user = userEvent.setup();
  render(
    <Workqueue
      orgSlug="test"
      user={{ id: "user", name: "Test User", role: "Member" }}
      queues={queues}
      page={2}
      period="next-month"
    />,
  );
  await user.click(screen.getByRole("button", { name: "Activity period: Next Month" }));
  expect(
    screen.getByRole("menuitemradio", { name: "Next Month" }).getAttribute("aria-checked"),
  ).toBe("true");
  await user.click(screen.getByRole("menuitemradio", { name: "Overdue" }));
  expect(push).toHaveBeenLastCalledWith("/crm/test/workqueue?queue=tasks&period=overdue", {
    scroll: false,
  });
  await user.click(screen.getByRole("button", { name: "Meetings 0" }));
  expect(window.location.pathname + window.location.search).toBe(
    "/crm/test/workqueue?queue=meetings&period=next-month",
  );
  await user.click(screen.getByRole("button", { name: "Activity period: Next Month" }));
  await user.click(screen.getByRole("menuitemradio", { name: "On a Specific Date" }));
  const field = screen.getByLabelText("On a Specific Date");
  await user.clear(field);
  await user.type(field, "2027-01-15");
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(push).toHaveBeenLastCalledWith("/crm/test/workqueue?queue=meetings&period=2027-01-15", {
    scroll: false,
  });
});

it("shows the permission state without exposing queue rows or table actions", () => {
  render(
    <Workqueue
      accessDenied
      orgSlug="test"
      user={{ id: "user", name: "Test User", role: "Member" }}
      queues={queues}
      page={1}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "You do not have permission to view this queue",
  );
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByText("Synthetic task")).toBeNull();
});

it("translates built-in task statuses while preserving custom display labels and stored values", () => {
  const field = taskField("Status", {
    label: "Status",
    dataType: "picklist",
    picklist: [
      { storedValue: "In Progress", displayValue: "In Progress" },
      { storedValue: "Completed", displayValue: "Team approval" },
      { storedValue: "Waiting on someone else", displayValue: "Waiting for input" },
    ],
  });
  const taskQueue = queues[0] as QueueData;
  const localized: QueueData = {
    ...taskQueue,
    columns: [field],
    result: {
      ...taskQueue.result,
      records: [
        { id: "a", fields: { Status: "In Progress" } },
        { id: "b", fields: { Status: "Completed" } },
        { id: "c", fields: { Status: "Waiting on someone else" } },
      ],
    },
  };
  render(
    <LanguageProvider language="tr">
      <Workqueue
        orgSlug="test"
        user={{ id: "user", name: "Test User", role: "Member" }}
        queues={[localized]}
        page={1}
      />
    </LanguageProvider>,
  );
  expect(screen.getByRole("columnheader", { name: "Durum" })).toBeTruthy();
  expect(screen.getByText("Devam Ediyor")).toBeTruthy();
  expect(screen.getByText("Team approval")).toBeTruthy();
  expect(screen.getByText("Girdi Bekleniyor")).toBeTruthy();
  expect(field.picklist?.[0]?.storedValue).toBe("In Progress");
});

it("counts the records waiting for a transition and opens them in My Jobs", async () => {
  render(
    <Workqueue
      orgSlug="test"
      user={{ id: "user", name: "Test User", role: "Member" }}
      queues={queues}
      blueprintCount={3}
      page={1}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Blueprint 3" }));
  expect(push).toHaveBeenCalledWith("/crm/test/tab/Approvals?tab=blueprint");
});

it("resizes workqueue table columns via drag and keyboard and persists widths per user", () => {
  localStorage.clear();
  resetPreferenceStoreForTests();
  const renderWithPrefs = () =>
    render(
      <PreferenceProvider orgSlug="test" userId="u1">
        <Workqueue
          orgSlug="test"
          user={{ id: "u1", name: "Test User", role: "Member" }}
          queues={queues}
          page={1}
        />
      </PreferenceProvider>,
    );
  const first = renderWithPrefs();
  const handle = screen.getByRole("separator", { name: "Width of the column Subject" });
  fireEvent.pointerDown(handle, { button: 0, clientX: 200 });
  fireEvent.pointerMove(handle, { clientX: 360 });
  fireEvent.pointerUp(handle);

  const header = screen.getByRole("columnheader", { name: "Subject" });
  expect(header.style.width).toBe("160px");
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(header.style.width).toBe("180px");

  // Reloading keeps the resized column width for this user.
  first.unmount();
  resetPreferenceStoreForTests();
  renderWithPrefs();
  expect(screen.getByRole("columnheader", { name: "Subject" }).style.width).toBe("180px");

  // Double-clicking resets back to the default width.
  fireEvent.doubleClick(screen.getByRole("separator", { name: "Width of the column Subject" }));
  expect(screen.getByRole("columnheader", { name: "Subject" }).style.width).toBe("");
});
