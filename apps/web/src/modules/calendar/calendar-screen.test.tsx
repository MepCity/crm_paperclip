import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { PreferenceProvider, resetPreferenceStoreForTests } from "@/lib/preferences";
import { render } from "@/test/render";
import { type CalendarLocation, DEFAULT_CALENDAR_PREFERENCES } from "./calendar-model";
import { CalendarScreen } from "./calendar-screen";

const { push, list, get, update, remove, fetchSeries, saveWithLater, saveAction, rememberAction } =
  vi.hoisted(() => ({
    push: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    fetchSeries: vi.fn(),
    saveWithLater: vi.fn(),
    saveAction: vi.fn(),
    rememberAction: vi.fn(async () => {}),
  }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/api/client/provider", () => ({
  useClientRecordService: () => ({
    ...{ list, get, update, delete: remove },
    getModule: async (apiName: string) => ({ apiName, fields: [] }),
  }),
}));
vi.mock("@/components/records/series/use-series", () => ({
  fetchSeries,
  saveWithLater,
  deleteSeriesFromHere: vi.fn(),
}));
vi.mock("@/app/crm/[orgSlug]/calendar/actions", () => ({
  saveCalendarPreferencesAction: saveAction,
  rememberCalendarViewAction: rememberAction,
  ownMeetingsForFile: vi.fn(),
}));
// The meeting window has its own tests; here it shows what the calendar handed it.
vi.mock("@/modules/meetings/meeting-information-dialog", () => ({
  MeetingInformationDialog: ({ initialValues }: { initialValues: Record<string, unknown> }) => (
    <div role="dialog" aria-label="Meeting Information">
      {JSON.stringify(initialValues)}
    </div>
  ),
}));

vi.mock("@/modules/calls/calls-create-control", () => ({
  renderCallsCreateControl: () => null,
  CallCreateDialog: ({ mode, start }: { mode: string; start?: string }) => (
    <div role="dialog" aria-label="Call">{`${mode} ${start}`}</div>
  ),
}));

beforeEach(() => {
  window.history.replaceState(null, "", "/crm/acme/calendar");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  resetPreferenceStoreForTests();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

type Rows = Partial<Record<"Events" | "Calls" | "Tasks", Record<string, unknown>[]>>;
/** Answers list reads per module; overdue reads get the rows whose filters mention overdue. */
function data(rows: Rows, overdue: Rows = {}) {
  list.mockImplementation(async (module: keyof Rows, query: { filters?: unknown }) => {
    const filters = JSON.stringify(query.filters ?? "");
    const isOverdue =
      (module === "Tasks" && filters.includes('"less_than"') && filters.includes("Status")) ||
      (module === "Calls" && filters.includes('"Overdue"') && !filters.includes("between"));
    const source = isOverdue ? overdue : rows;
    return {
      records: (source[module] ?? []).map((fields, index) => ({
        id: String(fields.id ?? `${module}-${index}`),
        fields,
      })),
      moreRecords: false,
    };
  });
}
function mount(
  location: Partial<CalendarLocation> = {},
  organization: Partial<Parameters<typeof CalendarScreen>[0]> = {},
) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
    >
      <CalendarScreen
        orgSlug="acme"
        userId="user-a"
        initialLocation={{
          view: "day",
          date: "2026-01-31",
          mine: true,
          kinds: ["meeting", "call", "task", "appointment"],
          ...location,
        }}
        initialPreferences={DEFAULT_CALENDAR_PREFERENCES}
        {...organization}
      />
    </QueryClientProvider>,
  );
}
const planning = {
  id: "meeting-a",
  Event_Title: "Planning",
  Start_DateTime: "2026-01-31T07:00:00Z",
  End_DateTime: "2026-01-31T08:00:00Z",
  Modified_Time: "2026-01-01T00:00:00Z",
};

const title = () => document.querySelector("[data-calendar-title]")?.textContent;

test("switches views, navigates dates, keeps them in the address and returns to today", async () => {
  data({});
  const user = userEvent.setup();
  mount();
  await screen.findByText("No events in this date range.");
  expect(screen.getByRole("grid", { name: "day calendar 2026-01-31" })).toBeTruthy();
  expect(window.location.search).toBe("?view=day&date=2026-01-31");
  const selector = within(screen.getByRole("group", { name: "Calendar view" }));
  await user.click(selector.getByRole("button", { name: "Week" }));
  await screen.findByRole("grid", { name: "week calendar 2026-01-31" });
  await user.click(screen.getByRole("button", { name: "Next week" }));
  await screen.findByRole("grid", { name: "week calendar 2026-02-07" });
  expect(window.location.search).toBe("?view=week&date=2026-02-07");
  await user.click(screen.getByRole("button", { name: "Previous week" }));
  await user.click(selector.getByRole("button", { name: "Month" }));
  await user.click(
    within(screen.getByRole("region", { name: "Calendar schedule" })).getByRole("button", {
      name: "Next month",
    }),
  );
  await screen.findByRole("grid", { name: "Month calendar 2026-02" });
  expect(title()).toBe("February 2026");
  expect(rememberAction.mock.calls).toEqual([
    ["acme", "week"],
    ["acme", "month"],
  ]);
  await user.click(screen.getByRole("button", { name: "All Users" }));
  expect(window.location.search).toBe("?view=month&date=2026-02-28&calendar=all");
  await user.click(screen.getByRole("button", { name: "Today" }));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(
    new Date(),
  );
  expect(window.location.search).toBe(`?view=month&date=${today}&calendar=all`);
});

test("keeps the mini month and an empty grid mounted while activities load", async () => {
  let finish!: (value: { records: []; moreRecords: boolean }) => void;
  list.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { container } = mount({ view: "month", date: "2026-08-01" });
  const grid = container.querySelector(".calendar-month-grid");
  expect(grid?.closest("[inert]")).toBeTruthy();
  expect(grid?.querySelectorAll(".calendar-month-row")).toHaveLength(6);
  expect(grid?.querySelector(".calendar-item")).toBeNull();
  expect(screen.getByRole("status").className).toBe("sr-only");
  expect(screen.getByRole("status").textContent).toBe("Loading calendar…");
  const sidebar = within(screen.getByRole("complementary", { name: "Calendars" }));
  expect(sidebar.getAllByRole("button", { name: /^Select date/ })).toHaveLength(42);

  await act(async () => finish({ records: [], moreRecords: false }));
  await waitFor(() => expect(grid?.closest("[inert]")).toBeNull());
  expect(container.querySelector(".calendar-month-grid")).toBe(grid);
});

test("the sign before the date opens months in the month view and days in the others", async () => {
  data({});
  const user = userEvent.setup();
  mount();
  await screen.findByText("No events in this date range.");
  expect(title()).toBe("Saturday, Jan 31, 2026");
  await user.click(screen.getByRole("button", { name: "Calendar date" }));
  const days = within(await screen.findByRole("dialog", { name: "Calendar date" }));
  await user.click(days.getByRole("button", { name: "Next month" }));
  await user.click(days.getByRole("button", { name: "Select date 2026-02-03" }));
  expect(title()).toBe("Tuesday, Feb 3, 2026");
  await user.click(
    within(screen.getByRole("group", { name: "Calendar view" })).getByRole("button", {
      name: "Month",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Calendar date" }));
  const months = within(await screen.findByRole("dialog", { name: "Calendar date" }));
  await user.click(months.getByRole("button", { name: "Next year" }));
  await user.click(months.getByRole("button", { name: "Oct" }));
  expect(title()).toBe("October 2027");
});

test("draws meetings, calls and tasks, filters types and opens an item with its actions", async () => {
  data({
    Events: [planning],
    Calls: [
      {
        id: "call-a",
        Subject: "Follow up",
        Call_Start_Time: "2026-01-31T10:00:00Z",
        Outgoing_Call_Status: "Completed",
      },
    ],
    Tasks: [{ id: "task-a", Subject: "Send offer", Due_Date: "2026-01-31", Status: "Not Started" }],
  });
  const user = userEvent.setup();
  mount();
  await screen.findByRole("button", {
    name: "Meeting: Planning, Jan 31, 2026, 10:00 AM – 11:00 AM",
  });
  expect(
    screen.getByRole("button", { name: "Call: Follow up, Jan 31, 2026, 01:00 PM – 01:15 PM" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Task: Send offer, Jan 31, 2026, All day" }),
  ).toBeTruthy();
  expect(screen.getByText("All-Day (1)")).toBeTruthy();
  expect(list).toHaveBeenCalledWith(
    "Events",
    expect.objectContaining({
      filters: expect.objectContaining({
        group: expect.arrayContaining([
          { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } },
        ]),
      }),
    }),
  );
  await user.click(screen.getByRole("button", { name: "Options" }));
  expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
    "Import",
    "Export",
    "Preferences",
    "Calendar Booking",
  ]);
  await user.click(screen.getByRole("menuitem", { name: "Preferences" }));
  saveAction.mockResolvedValue({ status: "success" });
  await user.click(screen.getByRole("checkbox", { name: "Calls" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveAction).toHaveBeenCalledWith(
    "acme",
    expect.objectContaining({ kinds: ["meeting", "task", "appointment"] }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: /^Call: Follow up/ })).toBeNull(),
  );
  expect(window.location.search).toBe(
    "?view=day&date=2026-01-31&types=meeting%2Ctask%2Cappointment",
  );
  const task = screen.getByRole("button", { name: /^Task: Send offer/ });
  task.focus();
  await user.keyboard("{Enter}");
  const popover = await screen.findByRole("dialog", { name: "Send offer" });
  update.mockResolvedValue({});
  await user.click(within(popover).getByRole("button", { name: "Mark as completed" }));
  expect(update).toHaveBeenCalledWith("Tasks", "task-a", { Status: "Completed" });
  await screen.findByText("Send offer was marked as completed.");
  screen.getByRole("button", { name: /^Meeting: Planning/ }).focus();
  await user.keyboard("{Enter}");
  const meeting = await screen.findByRole("dialog", { name: "Planning" });
  expect(within(meeting).queryByRole("button", { name: "Mark as completed" })).toBeNull();
  await user.click(within(meeting).getByRole("button", { name: "Edit" }));
  expect(push).toHaveBeenCalledWith("/crm/acme/tab/Meetings/meeting-a/edit");
});

test("a slot click asks for the activity and opens its form with the full hour", async () => {
  data({});
  const user = userEvent.setup();
  mount();
  await screen.findByRole("grid");
  const slot = () => screen.getByRole("button", { name: "Create event 2026-01-31T23:30" });
  await user.click(slot());
  const menu = await screen.findByRole("menu", { name: "Create event" });
  const choices = within(menu).getAllByRole("menuitem");
  expect(choices.map((item) => [item.textContent, item.getAttribute("aria-disabled")])).toEqual([
    ["New meeting", null],
    ["Schedule a call", null],
    ["New appointment", null],
    ["Mark as unavailable", null],
  ]);
  // Escape leaves without a form.
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(slot());
  await user.click(await screen.findByRole("menuitem", { name: "Schedule a call" }));
  expect((await screen.findByRole("dialog", { name: "Call" })).textContent).toBe(
    "schedule 2026-01-31T20:00:00.000Z",
  );
});

test("a drag keeps its own range and opens the meeting window at once", async () => {
  data({});
  mount();
  await screen.findByRole("grid");
  layOut();
  drag(
    screen.getByRole("button", { name: "Create event 2026-01-31T10:30" }),
    10.5 * 48,
    11.75 * 48,
  );
  expect((await screen.findByRole("dialog", { name: "Meeting Information" })).textContent).toBe(
    JSON.stringify({
      All_day: false,
      Start_DateTime: "2026-01-31T07:30:00.000Z",
      End_DateTime: "2026-01-31T08:45:00.000Z",
    }),
  );
  expect(screen.queryByRole("menu")).toBeNull();
});

test("a slot and the Create menu open the meeting window with the picked time", async () => {
  data({});
  const user = userEvent.setup();
  mount();
  await screen.findByRole("grid");
  await user.click(screen.getByRole("button", { name: "Create event 2026-01-31T23:30" }));
  await user.click(await screen.findByRole("menuitem", { name: "New meeting" }));
  expect((await screen.findByRole("dialog", { name: "Meeting Information" })).textContent).toBe(
    JSON.stringify({
      All_day: false,
      Start_DateTime: "2026-01-31T20:00:00.000Z",
      End_DateTime: "2026-01-31T21:00:00.000Z",
    }),
  );
  cleanup();
  data({});
  mount();
  await screen.findByRole("grid");
  await user.click(screen.getByRole("button", { name: "Create all-day event 2026-01-31" }));
  expect(
    (await screen.findByRole("dialog", { name: "Meeting Information" })).textContent,
  ).toContain('"All_day":true');
  cleanup();
  data({});
  mount();
  await screen.findByRole("grid");
  await user.click(screen.getByRole("button", { name: "Create" }));
  await user.click(screen.getByRole("menuitem", { name: "Call" }));
  expect(push).toHaveBeenCalledWith("/crm/acme/tab/Calls/create");
  await user.click(screen.getByRole("button", { name: "Create" }));
  await user.click(screen.getByRole("menuitem", { name: "Meeting" }));
  // Another day than today: the window starts at the beginning of working hours.
  expect(
    (await screen.findByRole("dialog", { name: "Meeting Information" })).textContent,
  ).toContain('"Start_DateTime":"2026-01-31T06:00:00.000Z"');
});

/** jsdom has no layout: the single day column is 100 px wide and 48 px an hour. */
function layOut() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.getAttribute("role") === "gridcell" &&
      this.getAttribute("aria-label") === "2026-01-31"
      ? new DOMRect(100, 0, 100, 24 * 48)
      : new DOMRect(0, 0, 0, 0);
  });
}
/** Each step in its own act: the window listens to a gesture only once it has started. */
function drag(target: Element, fromY: number, toY: number) {
  act(() => {
    fireEvent(
      target,
      new MouseEvent("pointerdown", { bubbles: true, clientX: 150, clientY: fromY, button: 0 }),
    );
  });
  act(() => {
    fireEvent(window, new MouseEvent("pointermove", { clientX: 150, clientY: toY }));
  });
  act(() => {
    fireEvent(window, new MouseEvent("pointerup", { clientX: 150, clientY: toY }));
  });
}

test("a drag saves the new time, can be undone, and refuses locked or changed records", async () => {
  data({ Events: [planning] });
  mount();
  const item = await screen.findByRole("button", { name: /^Meeting: Planning/ });
  layOut();
  get.mockResolvedValue({ id: "meeting-a", fields: planning });
  update.mockResolvedValue({});
  // 10:00 Istanbul to 12:00: two hours down.
  drag(item, 10.5 * 48, 12.5 * 48);
  await screen.findByText("Planning was moved.");
  expect(update).toHaveBeenCalledWith("Events", "meeting-a", {
    Start_DateTime: "2026-01-31T09:00:00.000Z",
    End_DateTime: "2026-01-31T10:00:00.000Z",
  });
  await userEvent.setup().click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByText("The move was undone.");
  expect(update).toHaveBeenLastCalledWith("Events", "meeting-a", {
    Start_DateTime: planning.Start_DateTime,
    End_DateTime: planning.End_DateTime,
  });
  update.mockClear();
  get.mockResolvedValue({
    id: "meeting-a",
    fields: { ...planning, Modified_Time: "2026-01-31T09:59:00Z" },
  });
  drag(screen.getByRole("button", { name: /^Meeting: Planning/ }), 10.5 * 48, 13.5 * 48);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Someone else changed this activity",
  );
  expect(update).not.toHaveBeenCalled();
  get.mockResolvedValue({ id: "meeting-a", fields: planning });
  update.mockRejectedValue(
    Object.assign(new Error("locked"), { code: "record_locked_for_approval" }),
  );
  drag(screen.getByRole("button", { name: /^Meeting: Planning/ }), 10.5 * 48, 14.5 * 48);
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain(
      "locked or read-only and can't be moved",
    ),
  );
});

test("a locked item is refused with a message and nothing is written", async () => {
  data({
    Events: [{ ...planning }],
  });
  list.mockImplementation(async (module: string) => ({
    records: module === "Events" ? [{ id: "meeting-a", fields: planning, $access: "read" }] : [],
    moreRecords: false,
  }));
  mount();
  const item = await screen.findByRole("button", { name: /^Meeting: Planning/ });
  layOut();
  drag(item, 10.5 * 48, 12.5 * 48);
  expect((await screen.findByRole("alert")).textContent).toContain("locked or read-only");
  expect(get).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

test("a repeating meeting asks whether the move reaches the later ones", async () => {
  data({ Events: [{ ...planning, Recurring_Activity: { RRULE: "FREQ=DAILY", series: "s" } }] });
  mount();
  const item = await screen.findByRole("button", { name: /^Meeting: Planning/ });
  layOut();
  fetchSeries.mockResolvedValue({ seriesId: "s", rule: "FREQ=DAILY", upcoming: 3 });
  get.mockResolvedValue({ id: "meeting-a", fields: planning });
  update.mockResolvedValue({});
  drag(item, 10.5 * 48, 11.5 * 48);
  const question = await screen.findByRole("alertdialog");
  await userEvent
    .setup()
    .click(within(question).getByRole("button", { name: "This and the later ones" }));
  await screen.findByText("Planning was moved.");
  // One request for all of them: what this one gets and what it was before.
  expect(update).not.toHaveBeenCalled();
  const fields = ["Start_DateTime", "End_DateTime"];
  const [start, end] = ["2026-01-31T08:00:00.000Z", "2026-01-31T09:00:00.000Z"];
  expect(saveWithLater).toHaveBeenCalledTimes(1);
  expect(saveWithLater).toHaveBeenCalledWith(
    "acme",
    { apiName: "Events", fields: [] },
    "meeting-a",
    {
      input: { Start_DateTime: start, End_DateTime: end },
      seen: { Start_DateTime: planning.Start_DateTime, End_DateTime: planning.End_DateTime },
      fields,
    },
  );
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

test("a move is not saved when it cannot be checked whether the meeting repeats", async () => {
  data({ Events: [{ ...planning, Recurring_Activity: { RRULE: "FREQ=DAILY", series: "s" } }] });
  mount();
  const item = await screen.findByRole("button", { name: /^Meeting: Planning/ });
  layOut();
  update.mockClear();
  fetchSeries.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  drag(item, 10.5 * 48, 11.5 * 48);
  expect((await screen.findByRole("alert")).textContent).toContain("Nothing was saved");
  expect(update).not.toHaveBeenCalled();
});

test("a repeating meeting is not deleted while it is unknown whether later ones exist", async () => {
  data({ Events: [{ ...planning, Recurring_Activity: { RRULE: "FREQ=DAILY", series: "s" } }] });
  mount();
  const item = await screen.findByRole("button", { name: /^Meeting: Planning/ });
  remove.mockClear();
  fetchSeries.mockRejectedValue(new TypeError("Failed to fetch"));
  const user = userEvent.setup();
  await user.click(item);
  const opened = await screen.findByRole("dialog", { name: /Planning/ });
  await user.click(within(opened).getByRole("button", { name: "Delete" }));
  await screen.findByText(/^Nothing was changed/);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(remove).not.toHaveBeenCalled();
});

test("the overdue counter shows only when something is overdue and lists it", async () => {
  data({});
  mount();
  await screen.findByRole("grid");
  await waitFor(() => expect(list).toHaveBeenCalledWith("Calls", expect.anything()));
  expect(screen.queryByRole("button", { name: /Overdue Activities/ })).toBeNull();
  cleanup();
  data(
    {},
    {
      Tasks: [{ id: "late", Subject: "Late task", Due_Date: "2020-01-01", Status: "Not Started" }],
      Calls: [
        {
          id: "late-call",
          Subject: "Late call",
          Call_Start_Time: "2020-01-01T09:00:00Z",
          Outgoing_Call_Status: "Overdue",
        },
      ],
    },
  );
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole("button", { name: "Overdue Activities (2)" }));
  const listed = await screen.findByRole("dialog", { name: "Overdue Activities (2)" });
  expect(within(listed).getAllByRole("listitem")).toHaveLength(2);
  await user.click(within(listed).getByRole("button", { name: /Late call/ }));
  const opened = await screen.findByRole("dialog", { name: "Late call" });
  await user.click(within(opened).getByRole("button", { name: "Mark as completed" }));
  expect(push).toHaveBeenCalledWith("/crm/acme/tab/Calls/late-call/edit?intent=complete");
});

test("calendar settings save working hours and week start for this user", async () => {
  data({});
  saveAction.mockResolvedValue({ status: "success" });
  const user = userEvent.setup();
  mount({ view: "week" });
  await screen.findByRole("grid", { name: "week calendar 2026-01-31" });
  expect(screen.getAllByRole("button", { name: /^Open day/ })[0]?.getAttribute("aria-label")).toBe(
    "Open day 2026-01-26",
  );
  await user.click(screen.getByRole("button", { name: "Options" }));
  await user.click(screen.getByRole("menuitem", { name: "Preferences" }));
  const dialog = screen.getByRole("dialog", { name: "Preferences" });
  await user.selectOptions(within(dialog).getByLabelText("Week starts on"), "0");
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(saveAction).toHaveBeenCalledWith("acme", {
    ...DEFAULT_CALENDAR_PREFERENCES,
    weekStartsOn: 0,
    kinds: ["meeting", "call", "task", "appointment"],
  });
  await screen.findByText("Calendar preferences saved.");
  expect(screen.getAllByRole("button", { name: /^Open day/ })[0]?.getAttribute("aria-label")).toBe(
    "Open day 2026-01-25",
  );
});

test("a holiday shows as a day off, and the organization's hours can be taken over", async () => {
  data({});
  saveAction.mockResolvedValue({ status: "success" });
  const user = userEvent.setup();
  mount(
    { view: "week" },
    {
      businessHours: { weekStartsOn: 1, workDays: [1, 2], workStart: "08:00", workEnd: "24:00" },
      holidays: [{ date: "2026-01-27", name: "Founding Day" }],
    },
  );
  expect(await screen.findByText(/· Founding Day/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Options" }));
  await user.click(screen.getByRole("menuitem", { name: "Preferences" }));
  const dialog = screen.getByRole("dialog", { name: "Preferences" });
  await user.selectOptions(within(dialog).getByLabelText("Default view"), "month");
  await user.click(
    within(dialog).getByRole("button", { name: "Use the organization's business hours" }),
  );
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(saveAction).toHaveBeenCalledWith("acme", {
    weekStartsOn: 1,
    workDays: [1, 2],
    workStart: "08:00",
    workEnd: "24:00",
    defaultView: "month",
    kinds: ["meeting", "call", "task", "appointment"],
  });
});

test("resizes the calendar left panel with keyboard and pointer, remembers width, and hides/shows the panel", async () => {
  data({});
  const user = userEvent.setup();
  const view = render(
    <PreferenceProvider orgSlug="acme" userId="user-a">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
      >
        <CalendarScreen
          orgSlug="acme"
          userId="user-a"
          initialLocation={{
            view: "week",
            date: "2026-01-31",
            mine: true,
            kinds: ["meeting", "call", "task", "appointment"],
          }}
          initialPreferences={DEFAULT_CALENDAR_PREFERENCES}
        />
      </QueryClientProvider>
    </PreferenceProvider>,
  );

  await screen.findByRole("grid", { name: "week calendar 2026-01-31" });
  const sidebar = screen.getByRole("complementary", { name: "Calendars" });
  const separator = within(sidebar).getByRole("separator", { name: "Resize calendar panel" });
  expect(separator.getAttribute("aria-valuemin")).toBe("260");
  expect(separator.getAttribute("aria-valuemax")).toBe("360");
  expect(separator.getAttribute("aria-valuenow")).toBe("260");
  expect(separator.className).toContain("calendar-sidebar-resize");

  // Keyboard resize + clamp at +100px (360px)
  separator.focus();
  await user.keyboard("{ArrowRight}{ArrowRight}");
  expect(separator.getAttribute("aria-valuenow")).toBe("300");
  expect(sidebar.style.getPropertyValue("--calendar-sidebar-width")).toBe("300px");

  // Pointer drag beyond max clamps to 360px
  fireEvent.pointerDown(separator, { button: 0, clientX: 296, pointerId: 1 });
  fireEvent.pointerMove(separator, { clientX: 500, pointerId: 1 });
  fireEvent.pointerUp(separator, { clientX: 500, pointerId: 1 });
  expect(separator.getAttribute("aria-valuenow")).toBe("360");

  // Remembered in browser storage across remounts
  view.unmount();
  resetPreferenceStoreForTests();
  render(
    <PreferenceProvider orgSlug="acme" userId="user-a">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
      >
        <CalendarScreen
          orgSlug="acme"
          userId="user-a"
          initialLocation={{
            view: "week",
            date: "2026-01-31",
            mine: true,
            kinds: ["meeting", "call", "task", "appointment"],
          }}
          initialPreferences={DEFAULT_CALENDAR_PREFERENCES}
        />
      </QueryClientProvider>
    </PreferenceProvider>,
  );
  const restored = await screen.findByRole("separator", { name: "Resize calendar panel" });
  expect(restored.getAttribute("aria-valuenow")).toBe("360");

  // Double-click resets to default
  fireEvent.doubleClick(restored);
  expect(restored.getAttribute("aria-valuenow")).toBe("260");

  // Panel icon hides and shows the left panel
  await user.click(screen.getByRole("button", { name: "Hide calendar panel" }));
  expect(screen.queryByRole("complementary", { name: "Calendars" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show calendar panel" }));
  expect(screen.getByRole("complementary", { name: "Calendars" })).toBeTruthy();

  // Day header row carries the 48px header class
  expect(document.querySelector(".calendar-day-header")).toBeTruthy();
});

test("month view draws 24px entries with right-aligned clock time, Turkish more link, hides Today when current and hides overdue strip", async () => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(
    new Date(),
  );
  // 14:00 UTC is 17:00 in Europe/Istanbul -> "05:00 ÖS" in 12-hour Turkish clock.
  data(
    {
      Events: [
        {
          id: "m1",
          Event_Title: "Customer review",
          Start_DateTime: `${today}T14:00:00Z`,
          End_DateTime: `${today}T15:00:00Z`,
        },
        {
          id: "m2",
          Event_Title: "Second meeting",
          Start_DateTime: `${today}T14:00:00Z`,
          End_DateTime: `${today}T15:00:00Z`,
        },
        {
          id: "m3",
          Event_Title: "Third meeting",
          Start_DateTime: `${today}T14:00:00Z`,
          End_DateTime: `${today}T15:00:00Z`,
        },
      ],
      Calls: [
        {
          id: "c1",
          Subject: "Completed call",
          Call_Start_Time: `${today}T14:00:00Z`,
          Outgoing_Call_Status: "Completed",
        },
      ],
      Tasks: [{ id: "t1", Subject: "Fifth task", Due_Date: today, Status: "Not Started" }],
    },
    {
      Tasks: [{ id: "late", Subject: "Late task", Due_Date: "2020-01-01", Status: "Not Started" }],
    },
  );
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={{ ...DEFAULT_FORMAT, language: "tr", locale: "tr-TR", clock: 12 }}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
        >
          <CalendarScreen
            orgSlug="acme"
            userId="user-a"
            initialLocation={{
              view: "month",
              date: today,
              mine: true,
              kinds: ["meeting", "call", "task", "appointment"],
            }}
            initialPreferences={DEFAULT_CALENDAR_PREFERENCES}
          />
        </QueryClientProvider>
      </FormatProvider>
    </LanguageProvider>,
  );

  // Month view renders single-line 24px entries with icon, truncated title and right-aligned time.
  const entry = await screen.findByRole("button", { name: /Customer review/ });
  expect(entry.className).toContain("calendar-month-item");
  expect(entry.style.height).toBe("var(--size-calendar-month-entry-height)");
  expect(entry.querySelector("svg")).toBeTruthy();
  expect(within(entry).getByText("05:00 ÖS").className).toContain("ml-auto");
  const miniToday = screen.getByRole("button", { name: `${today} tarihini seç` });
  expect(miniToday.getAttribute("data-has-events")).toBe("true");
  expect(miniToday.getAttribute("aria-current")).toBe("date");

  // 3 visible entries + centred blue "2 Daha fazla" with chevron under it.
  const more = screen.getByRole("button", { name: /2 etkinlik daha/ });
  expect(within(more).getByText("2 Daha fazla")).toBeTruthy();
  expect(more.querySelector("svg")).toBeTruthy();

  // Heading has bold month name and normal-weight year.
  const heading = document.querySelector("[data-calendar-title]") as HTMLElement;
  expect(heading.querySelector("b.font-bold")).toBeTruthy();
  expect(heading.className).toContain("font-normal");

  // Shown period contains today -> "Bugün" button is hidden; only two arrows appear.
  expect(screen.queryByRole("button", { name: "Bugün" })).toBeNull();

  // Overdue strip is NOT shown in month view.
  expect(screen.queryByRole("button", { name: /Süresi Geçmiş Etkinlikler/ })).toBeNull();

  // Navigating away from today's month shows "Bugün".
  await user.click(
    within(screen.getByRole("region", { name: "Takvim çizelgesi" })).getByRole("button", {
      name: "Sonraki ay",
    }),
  );
  expect(await screen.findByRole("button", { name: "Bugün" })).toBeTruthy();

  // Returning to today hides "Bugün" again.
  await user.click(screen.getByRole("button", { name: "Bugün" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Bugün" })).toBeNull());

  // Switching to week and day views restores the overdue strip.
  const views = within(screen.getByRole("group", { name: "Takvim görünümü" }));
  await user.click(views.getByRole("button", { name: "Hafta" }));
  expect(await screen.findByRole("button", { name: "Süresi Geçmiş Etkinlikler (1)" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Bugün" })).toBeNull();

  await user.click(views.getByRole("button", { name: "Gün" }));
  expect(await screen.findByRole("button", { name: "Süresi Geçmiş Etkinlikler (1)" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Bugün" })).toBeNull();
});

test("places the Turkish overdue chip under today in a week and uses a bar in day view", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-28T11:15:00Z"));
  data(
    {},
    {
      Tasks: Array.from({ length: 51 }, (_, index) => ({
        Subject: `Late task ${index}`,
        Due_Date: "2026-12-27",
        Status: "Not Started",
      })),
    },
  );
  const user = userEvent.setup();
  const { container } = render(
    <LanguageProvider language="tr">
      <FormatProvider format={{ ...DEFAULT_FORMAT, language: "tr", locale: "tr-TR", clock: 12 }}>
        <QueryClientProvider client={new QueryClient()}>
          <CalendarScreen
            orgSlug="acme"
            userId="user-a"
            initialLocation={{
              view: "week",
              date: "2026-12-28",
              mine: true,
              kinds: ["task"],
            }}
            initialPreferences={DEFAULT_CALENDAR_PREFERENCES}
          />
        </QueryClientProvider>
      </FormatProvider>
    </LanguageProvider>,
  );
  const label = "Süresi Geçmiş Etkinlikler (50+)";
  const chip = await screen.findByRole("button", { name: label });
  expect((chip.parentElement as HTMLElement).style.gridColumn).toBe("2");
  expect(chip.querySelector("[aria-hidden]")?.textContent).toBe("!");
  const todayHeader = screen.getByText("PTS 28");
  expect(todayHeader.getAttribute("data-today")).toBe("true");
  expect(todayHeader.parentElement?.style.gridColumn).toBe(chip.parentElement?.style.gridColumn);
  expect(title()).toBe("28 Ara 2026 – 03 Oca 2027");
  expect(screen.getByText("08:00 ÖÖ")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Önceki hafta" }));
  expect(screen.queryByRole("button", { name: label })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Sonraki hafta" }));
  await user.click(screen.getByRole("button", { name: "Gün" }));
  const bar = await screen.findByRole("button", { name: label });
  expect(bar.querySelector("[aria-hidden]")).toBeNull();
  expect(container.querySelector(".calendar-day-header")).toBeNull();
  expect(title()).toBe("28 Ara 2026 Pazartesi");
});
