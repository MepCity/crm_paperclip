import { ConflictError } from "@crm/core/errors";
import { type StickyNote, stickyNoteText } from "@crm/core/sticky-notes/model";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { apiFetch } from "@/lib/api/client/fetch";
import { render } from "@/test/render";
import { askStickyNotes } from "./events";
import { StickyNotesTool } from "./sticky-notes";

vi.mock("@/lib/api/client/fetch", () => ({ apiFetch: vi.fn() }));

const note = (id: string, text: string, rest: Partial<StickyNote> = {}): StickyNote => ({
  id,
  body: `<p>${text}</p>`,
  text,
  color: "yellow",
  x: 100,
  y: 100,
  width: 300,
  height: 260,
  z: 1,
  minimized: false,
  remindAt: null,
  remindedAt: null,
  reminderSeen: true,
  revision: 1,
  updatedAt: "2026-12-24T09:00:00.000Z",
  ...rest,
});

let stored: StickyNote[];
beforeEach(() => {
  stored = [note("a", "Call Ada"), note("b", "- \n- Buy tea", { z: 2, minimized: true })];
  vi.mocked(apiFetch).mockImplementation(async (_org, path, init) => {
    const id = path.split("/")[4];
    if (init?.method === "POST") {
      const made = note("c", "", { ...(init.body as object), body: "", z: 9 });
      stored = [...stored, made];
      return made;
    }
    if (init?.method === "DELETE") {
      stored = stored.filter((one) => one.id !== id);
      return null;
    }
    if (init?.method === "PATCH") {
      const {
        revision: _revision,
        front: _front,
        ...change
      } = init.body as Record<string, unknown>;
      stored = stored.map((one) =>
        one.id === id
          ? {
              ...one,
              ...change,
              ...(change.body ? { text: stickyNoteText(String(change.body)) } : {}),
              revision: one.revision + 1,
            }
          : one,
      );
      return stored.find((one) => one.id === id);
    }
    return { notes: stored };
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const changes = () =>
  vi
    .mocked(apiFetch)
    .mock.calls.filter(([, , init]) => init?.method === "PATCH")
    .map(([, path, init]) => [path.split("/")[4], init?.body]);

test("shows the notes over the page, keeps minimised ones in the list and opens them", async () => {
  const user = userEvent.setup();
  render(<StickyNotesTool orgSlug="o" />);
  expect(await screen.findByRole("group", { name: "Sticky note: Call Ada" })).toBeTruthy();
  expect(screen.queryByRole("group", { name: "Sticky note: Buy tea" })).toBeNull();
  const button = screen.getByRole("button", { name: "Sticky Notes" });
  await user.click(screen.getByRole("button", { name: "Minimise note" }));
  expect(screen.queryByTestId("sticky-note")).toBeNull();
  expect(document.activeElement).toBe(button);
  expect(changes()).toEqual([["a", expect.objectContaining({ minimized: true })]]);
  await user.click(button);
  await user.click(await screen.findByRole("button", { name: "Show note: Buy tea" }));
  const shown = await screen.findByRole("group", { name: "Sticky note: Buy tea" });
  expect(document.activeElement).toBe(within(shown).getByRole("textbox"));
});

test("saves the text by itself, and moves and resizes with the arrow keys", async () => {
  render(<StickyNotesTool orgSlug="o" />);
  const text = await screen.findByRole("textbox", { name: "Text of the note" });
  text.innerHTML = "<p>Call Ada at nine</p>";
  fireEvent.input(text);
  await waitFor(() =>
    expect(changes()).toEqual([["a", { body: expect.stringContaining("at nine"), revision: 1 }]]),
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "Move note" }), { key: "ArrowRight" });
  fireEvent.keyDown(screen.getByRole("button", { name: "Resize note" }), {
    key: "ArrowDown",
    shiftKey: true,
  });
  await waitFor(() => expect(changes()).toHaveLength(2));
  expect(changes()[1]?.[1]).toMatchObject({ x: 110, y: 100, width: 300, height: 310 });
});

test("asks before it deletes a note with words, and gives the focus back", async () => {
  const user = userEvent.setup();
  render(<StickyNotesTool orgSlug="o" />);
  await user.click(await screen.findByRole("button", { name: "Delete note" }));
  const question = await screen.findByRole("alertdialog", { name: "Delete this note?" });
  expect(question.textContent).toContain("Call Ada");
  await user.click(within(question).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByTestId("sticky-note")).toBeNull());
  expect(stored.map(({ id }) => id)).toEqual(["b"]);
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sticky Notes" })),
  );
});

test("lets the person choose when another window changed the same note", async () => {
  const user = userEvent.setup();
  render(<StickyNotesTool orgSlug="o" />);
  const text = await screen.findByRole("textbox", { name: "Text of the note" });
  stored = [note("a", "From the other window", { revision: 5 })];
  vi.mocked(apiFetch).mockRejectedValueOnce(new ConflictError("Changed."));
  text.innerHTML = "<p>Mine</p>";
  fireEvent.input(text);
  await user.click(
    await screen.findByRole("button", { name: "Use the other one" }, { timeout: 3_000 }),
  );
  expect(screen.getByRole("textbox", { name: "Text of the note" }).textContent).toBe(
    "From the other window",
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

test("marks a reminder that was not looked at, and creates notes for the command window", async () => {
  stored = [note("a", "Call Ada", { reminderSeen: false, minimized: true })];
  render(<StickyNotesTool orgSlug="o" />);
  expect(await screen.findByRole("button", { name: "Sticky Notes, 1 reminder" })).toBeTruthy();
  act(() => askStickyNotes({ action: "create" }));
  const made = await screen.findByRole("group", { name: "Sticky note: Empty note" });
  await waitFor(() => expect(document.activeElement).toBe(within(made).getByRole("textbox")));
  // At most twenty.
  cleanup();
  stored = Array.from({ length: 20 }, (_, index) => note(`n${index}`, "x", { minimized: true }));
  render(<StickyNotesTool orgSlug="o" />);
  await waitFor(() => expect(apiFetch).toHaveBeenCalled());
  await userEvent.click(screen.getByRole("button", { name: "Sticky Notes" }));
  const create = await screen.findByRole("button", { name: "Create New Sticky Note" });
  await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(true));
});

test("an answer that was asked for before a change does not take the change back", async () => {
  render(<StickyNotesTool orgSlug="o" />);
  const text = await screen.findByRole("textbox", { name: "Text of the note" });
  // The window gets the focus: the notes are read again, slowly.
  const old = stored;
  let answer = (_: unknown) => {};
  vi.mocked(apiFetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  fireEvent.focus(window);
  text.innerHTML = "<p>Written meanwhile</p>";
  fireEvent.input(text);
  await waitFor(() => expect(changes()).toHaveLength(1));
  act(() => askStickyNotes({ action: "create" }));
  await screen.findByRole("group", { name: "Sticky note: Empty note" });
  await act(async () => answer({ notes: old }));
  expect(screen.getByRole("group", { name: "Sticky note: Written meanwhile" })).toBeTruthy();
  expect(screen.getByRole("group", { name: "Sticky note: Empty note" })).toBeTruthy();
});

test("says so and tries again when the other text of a conflict cannot be read", async () => {
  render(<StickyNotesTool orgSlug="o" />);
  const text = await screen.findByRole("textbox", { name: "Text of the note" });
  vi.mocked(apiFetch)
    .mockRejectedValueOnce(new ConflictError("Changed."))
    .mockRejectedValueOnce(new Error("offline"));
  text.innerHTML = "<p>Mine</p>";
  fireEvent.input(text);
  expect((await screen.findByRole("alert", {}, { timeout: 3_000 })).textContent).toContain(
    "Not saved yet",
  );
});

test("a note moved in a small window keeps its size for the large one", async () => {
  stored = [note("a", "Wide", { width: 1_100, height: 700 })];
  vi.stubGlobal("innerWidth", 375);
  render(<StickyNotesTool orgSlug="o" />);
  fireEvent.keyDown(await screen.findByRole("button", { name: "Move note" }), {
    key: "ArrowDown",
  });
  await waitFor(() => expect(changes()).toHaveLength(1));
  expect(stored[0]).toMatchObject({ width: 1_100, height: 700 });
  vi.unstubAllGlobals();
});

test("does not ask about a text of its own whose answer was lost", async () => {
  render(<StickyNotesTool orgSlug="o" />);
  const text = await screen.findByRole("textbox", { name: "Text of the note" });
  // The first save arrived, but its answer did not: the next try finds the text already there.
  stored = [note("a", "Mine", { revision: 2 })];
  vi.mocked(apiFetch).mockRejectedValueOnce(new ConflictError("Changed."));
  text.innerHTML = "<p>Mine</p>";
  fireEvent.input(text);
  await waitFor(() => expect(changes()).toHaveLength(2), { timeout: 3_000 });
  expect(changes()[1]).toEqual(["a", { body: "<p>Mine</p>", revision: 2 }]);
  expect(screen.queryByRole("button", { name: "Use the other one" })).toBeNull();
});
