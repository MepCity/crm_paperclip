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

const layer = async () => {
  render(<StickyNotesTool orgSlug="o" />);
  await userEvent.click(screen.getByRole("button", { name: "Sticky Notes" }));
};

test("shows all notes in a layer over the page, makes them small and closes beside them", async () => {
  const user = userEvent.setup();
  await layer();
  const open = await screen.findByRole("group", { name: "Sticky note: Call Ada" });
  // The one that was made small shows its first words and can be made large again.
  const small = screen.getByRole("group", { name: "Sticky note: Buy tea" });
  expect(within(small).queryByRole("textbox")).toBeNull();
  await user.click(within(open).getByRole("button", { name: "Minimize" }));
  expect(within(open).queryByRole("textbox")).toBeNull();
  expect(changes()).toEqual([["a", expect.objectContaining({ minimized: true })]]);
  await user.click(within(small).getByRole("button", { name: "Restore" }));
  expect(within(small).getByRole("textbox")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.getAllByTestId("sticky-note")).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "Close the notes" }));
  expect(screen.queryByTestId("sticky-note")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sticky Notes" }));
});

test("takes the focus when it opens, so the way to the notes does not lead behind it", async () => {
  await layer();
  expect(document.activeElement).toBe(screen.getByTestId("sticky-notes"));
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close the notes" }));
});

test("offers four colours and the tools in the order of the reference", async () => {
  await layer();
  const note = await screen.findByRole("group", { name: "Sticky note: Call Ada" });
  expect(
    within(within(note).getByRole("toolbar"))
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label")),
  ).toEqual([
    "Font Size",
    "Bold",
    "Italic",
    "Underline",
    "Strikethrough",
    "Font Color",
    "Font Background Color",
    "Bullet List",
    "Numbered List",
  ]);
  await userEvent.click(within(note).getByRole("button", { name: "Background Color" }));
  for (const name of ["Yellow", "Pink", "Green", "Blue"])
    expect(screen.getByRole("button", { name })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Orange" })).toBeNull();
});

test("saves the text by itself, and moves and resizes with the arrow keys", async () => {
  await layer();
  const text = await screen.findByRole("textbox", { name: "Text of the note" });
  text.innerHTML = "<p>Call Ada at nine</p>";
  fireEvent.input(text);
  await waitFor(() =>
    expect(changes()).toEqual([["a", { body: expect.stringContaining("at nine"), revision: 1 }]]),
  );
  const card = within(text.closest("[data-testid=sticky-note]") as HTMLElement);
  fireEvent.keyDown(card.getByRole("button", { name: "Move note" }), { key: "ArrowRight" });
  fireEvent.keyDown(card.getByRole("button", { name: "Resize note" }), {
    key: "ArrowDown",
    shiftKey: true,
  });
  await waitFor(() => expect(changes()).toHaveLength(2));
  expect(changes()[1]?.[1]).toMatchObject({ x: 110, y: 100, width: 300, height: 310 });
});

test("asks before it deletes a note with words, and gives the focus back", async () => {
  const user = userEvent.setup();
  await layer();
  await user.click(
    await screen
      .findAllByRole("button", { name: "Delete" })
      .then(([first]) => first as HTMLElement),
  );
  const question = await screen.findByRole("alertdialog", {
    name: "Are you sure you want to delete the sticky note?",
  });
  expect(question.textContent).toContain("Call Ada");
  await user.click(within(question).getByRole("button", { name: "Yes" }));
  await waitFor(() => expect(screen.getAllByTestId("sticky-note")).toHaveLength(1));
  expect(stored.map(({ id }) => id)).toEqual(["b"]);
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sticky Notes" })),
  );
});

test("lets the person choose when another window changed the same note", async () => {
  const user = userEvent.setup();
  await layer();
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
  const button = await screen.findByRole("button", { name: "Sticky Notes, 1 reminder" });
  act(() => askStickyNotes({ action: "create" }));
  const made = await screen.findByRole("group", { name: "Sticky note: Empty note" });
  await waitFor(() => expect(document.activeElement).toBe(within(made).getByRole("textbox")));
  await userEvent.click(screen.getByRole("button", { name: "Close the notes" }));
  expect(button.getAttribute("aria-label")).toBe("Sticky Notes");
  // At most twenty.
  cleanup();
  stored = Array.from({ length: 20 }, (_, index) => note(`n${index}`, "x", { minimized: true }));
  await layer();
  await waitFor(() => expect(screen.getAllByTestId("sticky-note")).toHaveLength(20));
  await userEvent.click(screen.getByRole("button", { name: "Create New Sticky Note" }));
  expect(
    vi.mocked(apiFetch).mock.calls.filter(([, , init]) => init?.method === "POST"),
  ).toHaveLength(1);
});

test("an answer that was asked for before a change does not take the change back", async () => {
  await layer();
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
  await layer();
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
  await layer();
  fireEvent.keyDown(await screen.findByRole("button", { name: "Move note" }), {
    key: "ArrowDown",
  });
  await waitFor(() => expect(changes()).toHaveLength(1));
  expect(stored[0]).toMatchObject({ width: 1_100, height: 700 });
  vi.unstubAllGlobals();
});

test("does not ask about a text of its own whose answer was lost", async () => {
  await layer();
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

test("keeps deliberate overlap unchanged in a wide window", async () => {
  stored = [
    note("a", "First", { x: 100, y: 100, width: 300, height: 260, z: 1 }),
    note("b", "Second", { x: 180, y: 140, width: 300, height: 260, z: 2 }),
  ];
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("innerHeight", 720);
  await layer();
  const cards = await screen.findAllByTestId("sticky-note");
  expect(
    cards.map((card) => ({
      x: Number.parseFloat(card.style.left),
      y: Number.parseFloat(card.style.top),
      width: Number.parseFloat(card.style.width),
      height: Number.parseFloat(card.style.height),
    })),
  ).toEqual([
    { x: 100, y: 100, width: 300, height: 260 },
    { x: 180, y: 140, width: 300, height: 260 },
  ]);
  expect(changes()).toEqual([]);
  vi.unstubAllGlobals();
});

test("lays out notes without overlap at 360 and 768 px without saving, and follows pointer during drag and resize", async () => {
  const initial = [
    note("n1", "First", { x: 24, y: 24, width: 300, height: 260, z: 1 }),
    note("n2", "Second", { x: 348, y: 24, width: 300, height: 260, z: 2 }),
    note("n3", "Third", { x: 672, y: 24, width: 300, height: 260, z: 3 }),
  ];
  stored = initial.map((item) => ({ ...item }));

  for (const [width, height] of [
    [360, 640],
    [768, 720],
    [1280, 720],
  ] as const) {
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("innerHeight", height);
    await layer();
    const cards = await screen.findAllByTestId("sticky-note");
    expect(cards).toHaveLength(3);
    const rects = cards.map((card) => ({
      x: Number.parseFloat(card.style.left),
      y: Number.parseFloat(card.style.top),
      width: Number.parseFloat(card.style.width),
      height: Number.parseFloat(card.style.height),
    }));
    for (const rect of rects) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(width);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(height);
    }
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i];
        const b = rects[j];
        if (!a || !b) continue;
        const overlap =
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }
    }
    if (width === 1280) {
      expect(rects.map(({ x, y }) => ({ x, y }))).toEqual([
        { x: 24, y: 24 },
        { x: 348, y: 24 },
        { x: 672, y: 24 },
      ]);
    }
    cleanup();
  }

  expect(changes()).toEqual([]);
  expect(stored.map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual(
    initial.map(({ x, y, width, height }) => ({ x, y, width, height })),
  );

  // Dragging and resizing a note in a narrow window follows the pointer without snapping back.
  vi.stubGlobal("innerWidth", 360);
  vi.stubGlobal("innerHeight", 640);
  await layer();
  const firstCard = await screen.findByRole("group", { name: "Sticky note: First" });
  const resizeHandle = within(firstCard).getByRole("button", { name: "Resize note" });
  const startWidth = Number.parseFloat(firstCard.style.width);
  const startHeight = Number.parseFloat(firstCard.style.height);
  fireEvent.pointerDown(resizeHandle, { button: 0, pointerId: 2, clientX: 200, clientY: 200 });
  fireEvent.pointerMove(resizeHandle, { pointerId: 2, clientX: 220, clientY: 240 });
  expect(Number.parseFloat(firstCard.style.width)).toBe(startWidth + 20);
  expect(Number.parseFloat(firstCard.style.height)).toBe(startHeight + 40);
  fireEvent.pointerUp(resizeHandle, { pointerId: 2 });

  const startLeft = Number.parseFloat(firstCard.style.left);
  const startTop = Number.parseFloat(firstCard.style.top);
  const moveHandle = within(firstCard).getByRole("button", { name: "Move note" });
  fireEvent.pointerDown(moveHandle, { button: 0, pointerId: 1, clientX: 20, clientY: 20 });
  fireEvent.pointerMove(moveHandle, { pointerId: 1, clientX: 40, clientY: 100 });
  expect(Number.parseFloat(firstCard.style.left)).toBe(startLeft + 20);
  expect(Number.parseFloat(firstCard.style.top)).toBe(startTop + 80);
  fireEvent.pointerUp(moveHandle, { pointerId: 1 });
  vi.unstubAllGlobals();
});
