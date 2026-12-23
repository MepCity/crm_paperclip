import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { apiFetch } from "@/lib/api/client/fetch";
import { RemindersWindow } from "./reminders-window";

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
  vi.clearAllMocks();
});

test("opens by itself with the due reminders, grouped by day, newest first", async () => {
  render(<RemindersWindow orgSlug="o" openRequest={0} />);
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
  const first = render(<RemindersWindow orgSlug="o" openRequest={0} />);
  await user.click(await screen.findByRole("button", { name: "Dismiss Call with Bo" }));
  await waitFor(() => expect(screen.getByTestId("reminders-count").textContent).toBe("2"));
  expect(screen.queryByText("Call with Bo")).toBeNull();
  expect(screen.getByText("Call with Ada")).toBeTruthy();
  first.unmount();
  render(<RemindersWindow orgSlug="o" openRequest={0} />);
  await waitFor(() => expect(screen.getByTestId("reminders-count").textContent).toBe("2"));
  expect(screen.queryByText("Call with Bo")).toBeNull();
});

test("minimising keeps the window and the footer button opens it again", async () => {
  const user = userEvent.setup();
  const view = render(<RemindersWindow orgSlug="o" openRequest={0} />);
  await user.click(await screen.findByRole("button", { name: "Minimise" }));
  // In the utility strip, where it covers no button of a page footer.
  expect(screen.getByTestId("reminders-window").classList).toContain("bottom-0");
  expect(screen.getByRole("region", { name: "Reminders" })).toBeTruthy();
  expect(screen.queryByText("Call with Ada")).toBeNull();
  view.rerender(<RemindersWindow orgSlug="o" openRequest={1} />);
  expect(await screen.findByText("Call with Ada")).toBeTruthy();
});

test("stays closed with nothing due until the footer button asks", async () => {
  stored = [];
  const view = render(<RemindersWindow orgSlug="o" openRequest={0} />);
  await waitFor(() => expect(apiFetch).toHaveBeenCalled());
  expect(screen.queryByRole("region", { name: "Reminders" })).toBeNull();
  view.rerender(<RemindersWindow orgSlug="o" openRequest={1} />);
  expect(await screen.findByText("No reminders are due.")).toBeTruthy();
});

test("dismisses the ticked reminders together", async () => {
  const user = userEvent.setup();
  render(<RemindersWindow orgSlug="o" openRequest={0} />);
  await user.click(await screen.findByRole("checkbox", { name: "Select Call with Ada" }));
  await user.click(screen.getByRole("checkbox", { name: "Select Call with Cy" }));
  await user.click(screen.getByRole("button", { name: "Dismiss selected (2)" }));
  await waitFor(() => expect(screen.getByTestId("reminders-count").textContent).toBe("1"));
  expect(screen.getByText("Call with Bo")).toBeTruthy();
  expect(stored.map((item) => item.id)).toEqual(["b"]);
});

test("narrows to one module, and select all takes only what is listed", async () => {
  stored = [
    reminder("a", "Call with Ada", "2026-12-22T09:00:00.000Z"),
    {
      ...reminder("t", "Send the offer", "2026-12-22T08:00:00.000Z"),
      subject: {
        recordModule: "Tasks",
        recordId: "t",
        title: "Send the offer",
        startsAt: "2026-12-23",
      },
    },
  ];
  const user = userEvent.setup();
  render(<RemindersWindow orgSlug="o" openRequest={0} />);
  await user.selectOptions(await screen.findByRole("combobox", { name: "Module" }), "Tasks");
  expect(screen.queryByText("Call with Ada")).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "Select all reminders" }));
  await user.click(screen.getByRole("button", { name: "Dismiss selected (1)" }));
  expect(await screen.findByText("Call with Ada")).toBeTruthy();
  expect(stored.map((item) => item.id)).toEqual(["a"]);
});
