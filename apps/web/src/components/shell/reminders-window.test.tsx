import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { RemindersWindow } from "./reminders-window";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/client/fetch", () => ({ apiFetch: vi.fn() }));

const reminder = (id: string, title: string, createdAt: string) => ({
  id,
  kind: "activity_reminder",
  actor: null,
  seenAt: null,
  readAt: null,
  createdAt,
  subject: { recordModule: "Calls", recordId: id, title, startsAt: "2026-12-18T13:00:00.000Z" },
});

let stored: ReturnType<typeof reminder>[] = [];

beforeEach(() => {
  stored = [
    reminder("a", "Call with Ada", "2026-12-22T09:00:00.000Z"),
    reminder("b", "Call with Bo", "2026-12-22T08:00:00.000Z"),
    reminder("c", "Call with Cy", "2026-12-20T08:00:00.000Z"),
  ];
  vi.mocked(apiFetch).mockImplementation(async (_org, path, init) => {
    const read = /notifications\/(\w+)\/actions\/read$/.exec(path);
    if (read && init?.method === "POST") {
      stored = stored.filter((item) => item.id !== read[1]);
      return {};
    }
    expect(path).toContain("kind=activity_reminder&unread=true");
    return { items: stored, nextCursor: null };
  });
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

test("opens by itself with the due reminders, grouped by day, newest first", async () => {
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  const window = await screen.findByRole("region", { name: "Reminders" });
  expect(within(window).getByTestId("reminders-count").textContent).toBe("3");
  const links = within(window)
    .getAllByRole("link")
    .map((link) => link.textContent);
  expect(links).toEqual(["Call with Ada", "Call with Bo", "Call with Cy"]);
  expect(within(window).getAllByRole("heading", { level: 3 })).toHaveLength(2);
});

test("dismissing one removes only that one, and it stays away after a reload", async () => {
  const user = userEvent.setup();
  const first = render(<RemindersWindow orgSlug="o" userId="viewer" />);
  await user.click(await screen.findByRole("button", { name: "Dismiss Call with Bo" }));
  await waitFor(() => expect(screen.getByTestId("reminders-count").textContent).toBe("2"));
  expect(screen.queryByText("Call with Bo")).toBeNull();
  expect(screen.getByText("Call with Ada")).toBeTruthy();
  first.unmount();
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  await waitFor(() => expect(screen.getByTestId("reminders-count").textContent).toBe("2"));
  expect(screen.queryByText("Call with Bo")).toBeNull();
});

test("minimising hides the window for this session and the footer button toggles it", async () => {
  const user = userEvent.setup();
  const view = render(<RemindersWindow orgSlug="o" userId="viewer" />);
  const minimize = await screen.findByRole("button", { name: "Minimise" });
  expect(screen.getByTestId("reminders-window").hasAttribute("data-motion")).toBe(false);
  await user.click(minimize);
  const trigger = screen.getByRole("button", { name: "Activity Reminders" });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("region", { name: "Reminders" })).toBeNull();
  expect(screen.queryByRole("link", { name: stored[0]?.subject.title })).toBeNull();

  view.unmount();
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  await screen.findByText("3 due reminders");
  expect(screen.queryByRole("region", { name: "Reminders" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Activity Reminders" }));
  expect(await screen.findByRole("link", { name: stored[0]?.subject.title })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Activity Reminders" }));
  expect(screen.queryByRole("region", { name: "Reminders" })).toBeNull();
});

test("stays closed with nothing due until the footer button asks", async () => {
  stored = [];
  const user = userEvent.setup();
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  await waitFor(() => expect(apiFetch).toHaveBeenCalled());
  expect(screen.queryByRole("region", { name: "Reminders" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Activity Reminders" }));
  const window = await screen.findByRole("region", { name: "Reminders" });
  expect(within(window).getByText("No reminders are due.")).toBeTruthy();
});

test.each(["ready", "error"])("a manual open waits for the first request (%s)", async (outcome) => {
  let finishRequest!: () => void;
  vi.mocked(apiFetch).mockReturnValue(
    new Promise((resolve, reject) => {
      finishRequest =
        outcome === "error"
          ? () => reject(new Error("Request failed"))
          : () => resolve({ items: [], nextCursor: null });
    }),
  );
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Activity Reminders" }));
  const window = within(screen.getByRole("region", { name: "Reminders" }));
  expect(window.getByRole("status").textContent).toBe("Loading...");
  expect(window.queryByText("No reminders are due.")).toBeNull();
  expect(apiFetch).toHaveBeenCalledOnce();

  await act(async () => finishRequest());
  if (outcome === "error") {
    expect(window.getByRole("alert").textContent).toBe("Unable to load records.");
    expect(window.queryByText("No reminders are due.")).toBeNull();
  } else {
    expect(window.getByText("No reminders are due.")).toBeTruthy();
  }
  expect(window.queryByRole("status")).toBeNull();
});

test("dismisses the ticked reminders together", async () => {
  const user = userEvent.setup();
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  await user.click(await screen.findByRole("checkbox", { name: "Select Call with Ada" }));
  await user.click(screen.getByRole("checkbox", { name: "Select Call with Cy" }));
  await user.click(screen.getByRole("button", { name: "Dismiss selected (2)" }));
  await waitFor(() => expect(screen.getByTestId("reminders-count").textContent).toBe("1"));
  expect(screen.getByText("Call with Bo")).toBeTruthy();
  expect(stored.map((item) => item.id)).toEqual(["b"]);
});

test("shows select all after choosing a row and dismisses every checked reminder", async () => {
  const user = userEvent.setup();
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  const window = await screen.findByRole("region", { name: "Reminders" });
  expect(within(window).queryByRole("checkbox", { name: "Select all reminders" })).toBeNull();
  await user.click(
    within(window).getByRole("checkbox", { name: `Select ${stored[0]?.subject.title}` }),
  );
  await user.click(within(window).getByRole("checkbox", { name: "Select all reminders" }));
  await user.click(within(window).getByRole("button", { name: "Dismiss selected (3)" }));
  await waitFor(() => expect(stored).toHaveLength(0));
});

test("caps the closed badge and supports Escape from inside the window", async () => {
  stored = Array.from({ length: 34 }, (_, index) =>
    reminder(String(index), `Due task ${index + 1}`, "2026-12-25T08:00:00.000Z"),
  );
  const user = userEvent.setup();
  render(<RemindersWindow orgSlug="o" userId="viewer" />);
  const minimize = await screen.findByRole("button", { name: "Minimise" });
  minimize.focus();
  await user.keyboard("{Escape}");
  expect(screen.getByText("33+")).toBeTruthy();
  expect(screen.getByText("34 due reminders")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Activity Reminders" }));
});

test("renders the short Turkish day and the module and date on the second line", async () => {
  const task = reminder("task", "Teklif için takip", "2026-12-25T08:00:00.000Z");
  stored = [
    {
      ...task,
      subject: { ...task.subject, recordModule: "Tasks", startsAt: "2026-12-25" },
    },
  ];
  render(
    <LanguageProvider language="tr">
      <RemindersWindow orgSlug="o" userId="viewer" />
    </LanguageProvider>,
  );
  const window = await screen.findByRole("region", { name: "Anımsatıcılar" });
  expect(within(window).getByRole("heading", { name: "ARA 25" })).toBeTruthy();
  expect(within(window).getByText("Görev - 25.12.2026")).toBeTruthy();
});
