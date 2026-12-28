import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog, Modal } from "react-aria-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { announceNotification } from "@/lib/display/events";
import { type DisplayPatch, STANDARD, withPatch } from "@/lib/display/model";
import { render } from "@/test/render";
import { DisplayProvider, DisplaySeed, useDisplay } from "./display-provider";
import { KeyboardShortcuts } from "./keyboard-shortcuts";
import { FLASHES } from "./screen-aids";

const { router, path } = vi.hoisted(() => ({
  router: { push: vi.fn() },
  path: { now: "/crm/acme" },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => path.now }));

const words = { on: "On", off: "Off", required: "Required" };
const root = document.documentElement;
const answers = vi.fn();

beforeEach(() => {
  path.now = "/crm/acme";
  router.push.mockReset();
  answers.mockReset().mockImplementation(async () => Response.json(STANDARD));
  vi.stubGlobal("fetch", answers);
  // jsdom lays nothing out; everything on these pages is shown.
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
});

function show(patch: DisplayPatch, children: React.ReactNode = null) {
  return render(
    <DisplayProvider userId="me" initial={withPatch(STANDARD, patch)} words={words}>
      <ToastProvider>{children}</ToastProvider>
    </DisplayProvider>,
  );
}
function Night() {
  const { settings, change } = useDisplay();
  return (
    <button type="button" onClick={() => change({ mode: "night" })}>
      {settings.mode}
    </button>
  );
}
const sent = () =>
  answers.mock.calls
    .filter(([, init]) => init?.method === "PUT")
    .map(([, init]) => JSON.parse(init.body));

describe("display settings of a person", () => {
  it("follow other tabs, and a tab that was still loading asks for what it missed", async () => {
    const open: { onmessage?: (event: { data: unknown }) => void }[] = [];
    const said: unknown[] = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage?: (event: { data: unknown }) => void;
        constructor() {
          open.push(this);
        }
        postMessage(data: unknown) {
          said.push(data);
        }
        close() {}
      },
    );
    show({}, <Night />);
    expect(said).toEqual([{ owner: "me", patch: null }]);
    const hear = (data: unknown) => act(() => open.at(-1)?.onmessage?.({ data }));
    hear({ owner: "me", patch: null });
    hear({ owner: "somebody", patch: { mode: "night" } });
    expect(root.dataset.mode).toBeUndefined();
    expect(said).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "day" }));
    expect(said.at(-1)).toEqual({ owner: "me", patch: { mode: "night" } });
    hear({ owner: "me", patch: { mode: "auto", contrast: "high" } });
    expect(root.dataset.mode).toBe("auto");
    hear({ owner: "me", patch: null });
    expect(said.at(-1)).toEqual({ owner: "me", patch: { mode: "auto", contrast: "high" } });
  });
  it("stand on the page root and are saved when they change", async () => {
    show({ textSize: "large" }, <Night />);
    expect(root.dataset.textSize).toBe("large");
    expect(root.dataset.mode).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "day" }));
    expect(root.dataset.mode).toBe("night");
    await waitFor(() => expect(sent()).toEqual([{ mode: "night" }]));
  });

  it("do not touch pages for people outside", () => {
    path.now = "/portal/acme";
    show({ mode: "night" });
    expect(root.dataset.mode).toBeUndefined();
  });

  it("go back to what is stored when saving fails", async () => {
    answers.mockImplementation(async (_, init) =>
      init?.method === "PUT" ? new Response(null, { status: 500 }) : Response.json(STANDARD),
    );
    show({}, <Night />);
    fireEvent.click(screen.getByRole("button", { name: "day" }));
    expect(root.dataset.mode).toBe("night");
    await screen.findByText(/could not be saved/);
    await waitFor(() => expect(root.dataset.mode).toBeUndefined());
  });

  it("arrive with a sign-in that keeps the document", () => {
    render(
      <DisplayProvider userId={null} initial={null} words={words}>
        <DisplaySeed userId="me" settings={withPatch(STANDARD, { mode: "night" })} />
      </DisplayProvider>,
    );
    expect(root.dataset.mode).toBe("night");
  });

  it("end with a sign-out that keeps the document, for the next person too", async () => {
    const open: { onmessage?: (event: { data: unknown }) => void }[] = [];
    const said: unknown[] = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage?: (event: { data: unknown }) => void;
        constructor() {
          open.push(this);
        }
        postMessage(data: unknown) {
          said.push(data);
        }
        close() {}
      },
    );
    const page = (userId: string | null, seed?: boolean) => (
      <DisplayProvider userId={userId} initial={userId ? STANDARD : null} words={words}>
        <Night />
        {seed ? <DisplaySeed userId="next" settings={STANDARD} /> : null}
      </DisplayProvider>
    );
    const { rerender } = render(page("me"));
    await userEvent.click(screen.getByRole("button", { name: "day" }));
    path.now = "/sign-in";
    rerender(page(null));
    // The list of organizations comes before the root layout knows who signed in.
    path.now = "/orgs";
    rerender(page(null));
    expect(root.dataset.mode).toBeUndefined();
    path.now = "/crm/acme";
    rerender(page(null, true));
    expect(root.dataset.mode).toBeUndefined();
    said.length = 0;
    act(() => open.at(-1)?.onmessage?.({ data: { owner: "next", patch: null } }));
    expect(said).toEqual([]);
  });

  it("take over what the first version kept in the browser, once and for this person only", async () => {
    localStorage.setItem("crm:pref:acme:me:accessibility:text-size", '"larger"');
    localStorage.setItem("crm:pref:acme:me:accessibility:contrast", '"high"');
    localStorage.setItem("crm:pref:acme:other:accessibility:text-size", '"large"');
    show({});
    expect(root.dataset.textSize).toBe("largest");
    await waitFor(() => expect(sent()).toEqual([{ textSize: "largest", contrast: "high" }]));
    expect(Object.keys(localStorage)).toEqual(["crm:pref:acme:other:accessibility:text-size"]);
  });
});

describe("keyboard shortcuts", () => {
  const page = (
    <>
      <KeyboardShortcuts orgSlug="acme" />
      <nav aria-label="Pages">Menu</nav>
      <input aria-label="Name" />
      <button
        type="button"
        data-shortcut="search"
        onClick={() => root.setAttribute("data-hit", "")}
      >
        Search
      </button>
    </>
  );

  it("do nothing until they are switched on", async () => {
    show({}, page);
    await userEvent.keyboard("/zt");
    expect(root.hasAttribute("data-hit")).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("press the control of the page and open tabs", async () => {
    show({ shortcuts: true }, page);
    await userEvent.keyboard("/");
    expect(root.hasAttribute("data-hit")).toBe(true);
    await userEvent.keyboard("zt");
    expect(router.push).toHaveBeenCalledWith("/crm/acme/tab/Tasks/list");
    await userEvent.keyboard("zh");
    expect(router.push).toHaveBeenLastCalledWith("/crm/acme");
  });

  it("leave typing alone", async () => {
    show({ shortcuts: true }, page);
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
    await userEvent.type(field, "a/zt");
    expect(field.value).toBe("a/zt");
    expect(root.hasAttribute("data-hit")).toBe(false);
  });

  it("leave letters to a list that finds its entries by them", async () => {
    show(
      { shortcuts: true },
      <>
        {page}
        <button type="button" aria-haspopup="listbox">
          Stage
        </button>
        <div role="listbox" aria-label="Stages" tabIndex={0} />
      </>,
    );
    for (const place of [
      screen.getByRole("button", { name: "Stage" }),
      screen.getByRole("listbox", { name: "Stages" }),
    ]) {
      place.focus();
      await userEvent.keyboard("/zt");
    }
    expect(root.hasAttribute("data-hit")).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("do not reach behind an open window, but work beside an open calendar", async () => {
    const save = vi.fn();
    const form = (extra: React.ReactNode) => (
      <>
        <KeyboardShortcuts orgSlug="acme" />
        <button type="button" data-shortcut="save" onClick={save}>
          Save
        </button>
        {extra}
      </>
    );
    const keys = { shortcuts: true, shortcutKeys: { home: "ctrl+h" } };
    const { unmount } = show(
      keys,
      form(
        <Modal isOpen>
          <Dialog aria-label="Pick an account">Accounts</Dialog>
        </Modal>,
      ),
    );
    await userEvent.keyboard("{Control>}sh{/Control}");
    expect(save).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    unmount();
    const other = show(keys, form(<div role="dialog" aria-modal="true" aria-label="Channel" />));
    await userEvent.keyboard("{Control>}s{/Control}");
    expect(save).not.toHaveBeenCalled();
    other.unmount();
    show(keys, form(<section role="dialog" aria-label="Calendar" />));
    await userEvent.keyboard("{Control>}s{/Control}");
    expect(save).toHaveBeenCalledOnce();
  });

  it("follow the person's own keys and show them", async () => {
    show({ shortcuts: true, shortcutKeys: { search: "g s", showShortcuts: "?" } }, page);
    await userEvent.keyboard("/");
    expect(root.hasAttribute("data-hit")).toBe(false);
    await userEvent.keyboard("gs");
    expect(root.hasAttribute("data-hit")).toBe(true);
    await userEvent.keyboard("?");
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(dialog.textContent).toContain("Search recordsGthenS");
  });

  it("accepts the next shortcut while the shortcuts dialog is still exiting", async () => {
    show({ shortcuts: true }, page);
    const user = userEvent.setup();
    await user.keyboard("z/");
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    let finish = () => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    Object.defineProperty(dialog.parentElement, "getAnimations", {
      value: () => [{ finished }],
    });

    await user.keyboard("{Escape}");
    expect(dialog.isConnected).toBe(true);
    expect(dialog.closest("[inert]")).toBeTruthy();
    await user.keyboard("zt");
    expect(router.push).toHaveBeenCalledWith("/crm/acme/tab/Tasks/list");
    await act(async () => finish());
  });

  it("list the parts of the page and move the keyboard there", async () => {
    show({ landmarks: true }, page);
    await userEvent.keyboard("{Shift>}L{/Shift}");
    await userEvent.click(await screen.findByRole("button", { name: /Menu.*Pages/ }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("navigation", { name: "Pages" })),
    );
  });
});

describe("aids on the screen", () => {
  it("magnify the text under the pointer while Alt is held", () => {
    const { container } = show({ magnify: true }, <p>A small text</p>);
    document.elementFromPoint = () => screen.queryByText("A small text", { selector: "p" });
    fireEvent.pointerMove(window, { clientX: 5, clientY: 5 });
    expect(container.querySelector("[data-magnifier]")).toBeNull();
    fireEvent.keyDown(window, { key: "Alt" });
    expect(container.querySelector("[data-magnifier]")?.textContent).toBe("A small text");
    fireEvent.keyUp(window, { key: "Alt" });
    expect(container.querySelector("[data-magnifier]")).toBeNull();
  });

  it("darken the page but for a window of the chosen size", () => {
    const { container } = show({
      readingFocus: true,
      focusSize: "custom",
      focusHeight: 100,
      focusWidth: 400,
      focusMask: 80,
    });
    const mask = container.querySelector<HTMLElement>("[data-reading-focus]");
    expect(mask?.style.width).toBe("400px");
    expect(mask?.style.height).toBe("100px");
    expect(mask?.style.boxShadow).toContain("80%");
  });

  it("flash twice for a notification, slower than three times a second", () => {
    vi.useFakeTimers();
    const { container } = show({ flash: true });
    const lit = () => Boolean(container.querySelector("[data-screen-flash]"));
    act(announceNotification);
    const seen: boolean[] = [];
    for (let time = 0; time < 3000; time += 50) {
      act(() => vi.advanceTimersByTime(50));
      seen.push(lit());
    }
    expect(seen.filter((one, at) => one && !seen[at - 1])).toHaveLength(2);
    expect(seen.at(-1)).toBe(false);
    expect(1000 / (FLASHES.lit + FLASHES.dark)).toBeLessThan(3);
  });

  it("put a named frame around the parts of the page", async () => {
    const { container } = show({ landmarks: true }, <main>Text</main>);
    await waitFor(() =>
      expect(container.querySelector('[data-landmark="main"]')?.textContent).toBe("Main part"),
    );
  });
});

describe("standard order of the keyboard", () => {
  const page = (
    <>
      <button type="button">One</button>
      <button type="button" disabled>
        Two
      </button>
      <button type="button">Three</button>
    </>
  );
  const focused = () =>
    document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

  it("stops at controls that are switched off, both ways", async () => {
    show({ standardOrder: true }, page);
    screen.getByRole("button", { name: "One" }).focus();
    await userEvent.tab();
    expect(focused()).toBe("Two");
    expect(document.activeElement?.getAttribute("aria-disabled")).toBe("true");
    await userEvent.tab();
    expect(focused()).toBe("Three");
    expect(document.querySelector("[data-order-stand-in]")).toBeNull();
    await userEvent.tab({ shift: true });
    expect(focused()).toBe("Two");
    await userEvent.tab({ shift: true });
    expect(focused()).toBe("One");
  });

  it("is the browser's own without the setting", async () => {
    show({}, page);
    screen.getByRole("button", { name: "One" }).focus();
    await userEvent.tab();
    expect(focused()).toBe("Three");
  });
});
