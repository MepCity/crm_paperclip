import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisplayProvider } from "@/components/display/display-provider";
import { setCommandKeys } from "@/lib/display/command-keys";
import { type DisplayPatch, STANDARD, withPatch } from "@/lib/display/model";
import { render } from "@/test/render";
import { AccessibilityScreen } from "./accessibility-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  usePathname: () => "/crm/acme/settings/accessibility",
}));

const save = vi.fn();
beforeEach(() => {
  save.mockReset();
  vi.stubGlobal("fetch", async (_: string, init?: RequestInit) => {
    if (init?.method === "PUT") save(JSON.parse(String(init.body)));
    return Response.json(STANDARD);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const { name } of [...document.documentElement.attributes])
    document.documentElement.removeAttribute(name);
});

const show = (patch: DisplayPatch = {}) =>
  render(
    <DisplayProvider
      userId="me"
      initial={withPatch(STANDARD, patch)}
      words={{ on: "On", off: "Off", required: "Required" }}
    >
      <AccessibilityScreen />
    </DisplayProvider>,
  );
const row = (setting: string) =>
  document.querySelector<HTMLElement>(`[data-accessibility-setting="${setting}"]`) as HTMLElement;

describe("accessibility settings", () => {
  it("apply and are saved at once", async () => {
    show();
    await userEvent.click(within(row("textSize")).getByRole("radio", { name: "Largest" }));
    await userEvent.click(screen.getByRole("switch", { name: "Underline links" }));
    expect(document.documentElement.dataset.textSize).toBe("largest");
    expect(document.documentElement.hasAttribute("data-underline-links")).toBe(true);
    await waitFor(() =>
      expect(Object.assign({}, ...save.mock.calls.map(([body]) => body))).toEqual({
        textSize: "largest",
        underlineLinks: true,
      }),
    );
  });

  it("are found by a word of their name or description", async () => {
    show();
    const search = screen.getByRole("textbox", { name: "Search settings" });
    await userEvent.type(search, "option on a mac");
    expect(document.querySelectorAll("[data-accessibility-setting]")).toHaveLength(1);
    expect(row("magnify")).toBeTruthy();
    await userEvent.clear(search);
    await userEvent.type(search, "xyz");
    expect(screen.getByRole("status").textContent).toContain("No setting matches");
  });

  it("return to the standard after a question, without the look", async () => {
    show({ mode: "night", flash: true, shortcutKeys: { search: "g" } });
    await userEvent.click(screen.getByRole("button", { name: "Reset to standard" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reset to standard" }));
    expect(screen.getByRole<HTMLInputElement>("switch", { name: /Flash/ }).checked).toBe(false);
    await waitFor(() => expect(save).toHaveBeenCalled());
    const [body] = save.mock.calls[0] ?? [];
    expect(body).toMatchObject({ flash: null, shortcutKeys: null });
    expect(body).not.toHaveProperty("mode");
    expect(document.documentElement.dataset.mode).toBe("night");
  });

  it("show the sizes of an own reading window only for that choice", async () => {
    show({ readingFocus: true });
    expect(screen.queryByRole("slider")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "My own size" }));
    expect(screen.getAllByRole("slider")).toHaveLength(3);
  });

  it("give each part of the page its own colour", async () => {
    show({ landmarks: true });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Colour of Menu" }), "Red");
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ landmarkColors: { navigation: "red" } }),
    );
  });
});

describe("own shortcuts", () => {
  const line = (action: string) =>
    document.querySelector<HTMLElement>(`[data-shortcut-row="${action}"]`) as HTMLElement;

  it("take the pressed keys", async () => {
    show({ shortcuts: true });
    await userEvent.click(
      screen.getByRole("button", { name: "Change the keys of Search records" }),
    );
    await userEvent.keyboard("gos");
    await waitFor(() => expect(line("search").textContent).toContain("GthenOthenS"));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ shortcutKeys: { search: "g o s" } }));
  });

  it("refuse keys another action uses", async () => {
    show({ shortcuts: true, shortcutKeys: { home: "g o h" } });
    await userEvent.click(
      screen.getByRole("button", { name: "Change the keys of Search records" }),
    );
    await userEvent.keyboard("goh");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Home already uses these keys",
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("refuse keys of the command window while it has them", async () => {
    setCommandKeys(["cc", "gh"]);
    try {
      show({ shortcuts: true });
      const change = () =>
        userEvent.click(screen.getByRole("button", { name: "Change the keys of Search records" }));
      await change();
      await userEvent.keyboard("cc");
      expect((await screen.findByRole("alert", {}, { timeout: 3000 })).textContent).toContain(
        "command window",
      );
      expect(save).not.toHaveBeenCalled();
      setCommandKeys([]);
      await change();
      await userEvent.keyboard("cc");
      await waitFor(() => expect(save).toHaveBeenCalledWith({ shortcutKeys: { search: "c c" } }), {
        timeout: 3000,
      });
    } finally {
      setCommandKeys([]);
    }
  });

  it("can be taken away, but not from Home", async () => {
    show({ shortcuts: true });
    await userEvent.click(
      screen.getByRole("button", { name: "Remove the keys of Edit the record" }),
    );
    expect(line("edit").textContent).toContain("No keys");
    const home = screen.getByRole<HTMLButtonElement>("button", { name: "Remove the keys of Home" });
    expect(home.disabled).toBe(true);
  });

  it("lead to another tab", async () => {
    show({ shortcuts: true });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Add a tab" }), "Leads");
    await userEvent.keyboard("glk");
    await waitFor(() => expect(line("tab:Leads").textContent).toContain("GthenLthenK"));
  });
});
