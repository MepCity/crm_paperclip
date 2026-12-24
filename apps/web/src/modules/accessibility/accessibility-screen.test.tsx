import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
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

const openTab = (name: string) => userEvent.click(screen.getByRole("tab", { name }));
const cards = () =>
  [...document.querySelectorAll<HTMLElement>("[data-accessibility-setting]")].map(
    (card) => card.dataset.accessibilitySetting,
  );

describe("accessibility settings", () => {
  it("stand on three tabs in the order of the reference", async () => {
    show();
    expect(cards()).toEqual([
      "reader",
      "zoom",
      "font",
      "textSize",
      "spacing",
      "magnify",
      "motion",
      "switchLabels",
      "strikeDisabled",
      "formModes",
      "mandatoryMark",
      "errorColor",
      "flash",
      "landmarks",
    ]);
    await openTab("Motor");
    expect(cards()).toEqual(["shortcuts", "voice"]);
    expect(within(row("voice")).getByText("Not available yet")).toBeTruthy();
    await openTab("Interaction");
    expect(cards()).toEqual(["readingFocus", "underlineLinks", "standardOrder"]);
  });

  it("are tried in a window and kept only with Apply", async () => {
    show();
    const preview = () =>
      userEvent.click(screen.getByRole("button", { name: "Live Preview: Font Size" }));
    await preview();
    const size = () =>
      within(screen.getByTestId("display-trial")).getByRole("slider", { name: "Size" });
    fireEvent.change(size(), { target: { value: "3" } });
    expect(document.documentElement.dataset.textSize).toBe("largest");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.documentElement.dataset.textSize).toBeUndefined());
    expect(save).not.toHaveBeenCalled();
    await preview();
    fireEvent.change(size(), { target: { value: "2" } });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ textSize: "large" }));
    expect(document.documentElement.dataset.textSize).toBe("large");
  });

  it("show what a mandatory field and an error will look like", async () => {
    show({ mandatoryMark: "label" });
    expect(row("mandatoryMark").textContent).toContain("Name (Required)");
    await userEvent.click(within(row("mandatoryMark")).getByRole("button", { name: /Required/ }));
    await userEvent.click(await screen.findByRole("option", { name: "Asterisk" }));
    expect(row("mandatoryMark").textContent).toContain("Name *");
    await userEvent.click(within(row("errorColor")).getByRole("button", { name: /Color/ }));
    expect(screen.getAllByRole("option")).toHaveLength(22);
  });

  it("let a person who has the high contrast on leave it, and offer it to nobody else", async () => {
    show({ contrast: "high" });
    expect(document.documentElement.dataset.contrast).toBe("high");
    await userEvent.click(
      within(row("contrast") as HTMLElement).getAllByRole("radio")[0] as Element,
    );
    expect(document.documentElement.dataset.contrast).not.toBe("high");
    // The card stays, so that a slip can be taken back.
    expect(row("contrast")).not.toBeNull();
    cleanup();
    show();
    expect(row("contrast")).toBeNull();
  });

  it("apply and are saved at once", async () => {
    show({ spacing: "widen" });
    fireEvent.change(within(row("textSize")).getByRole("slider"), { target: { value: "3" } });
    await userEvent.click(within(row("spacing")).getByRole("button", { name: "Reset" }));
    await openTab("Interaction");
    await userEvent.click(screen.getByRole("switch", { name: "Underline Links" }));
    expect(document.documentElement.dataset.textSize).toBe("largest");
    expect(document.documentElement.hasAttribute("data-underline-links")).toBe(true);
    await waitFor(() =>
      expect(Object.assign({}, ...save.mock.calls.map(([body]) => body))).toEqual({
        textSize: "largest",
        spacing: null,
        underlineLinks: true,
      }),
    );
  });

  it("are found by a word of their name or description", async () => {
    show();
    const search = screen.getByRole("textbox", { name: "Search" });
    await userEvent.type(search, "option on a mac");
    expect(document.querySelectorAll("[data-accessibility-setting]")).toHaveLength(1);
    expect(row("magnify")).toBeTruthy();
    await userEvent.clear(search);
    await userEvent.type(search, "xyz");
    expect(screen.getByRole("status").textContent).toContain("No setting matches");
  });

  it("return to the standard after a question, without the look", async () => {
    show({ mode: "night", flash: true, shortcutKeys: { search: "g" } });
    await userEvent.click(screen.getByRole("button", { name: "Reset to default" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reset to default" }));
    expect(screen.getByRole<HTMLInputElement>("switch", { name: /Flash/ }).checked).toBe(false);
    await waitFor(() => expect(save).toHaveBeenCalled());
    const [body] = save.mock.calls[0] ?? [];
    expect(body).toMatchObject({ flash: null, shortcutKeys: null });
    expect(body).not.toHaveProperty("mode");
    expect(document.documentElement.dataset.mode).toBe("night");
  });

  it("show the sizes of an own reading window only for that choice", async () => {
    show({ readingFocus: true });
    await openTab("Interaction");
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
  const openKeys = async () => {
    await openTab("Motor");
    await userEvent.click(screen.getByRole("button", { name: "View Shortcuts" }));
  };
  const line = (action: string) =>
    document.querySelector<HTMLElement>(`[data-shortcut-row="${action}"]`) as HTMLElement;

  it("take the pressed keys", async () => {
    show({ shortcuts: true });
    await openKeys();
    await userEvent.click(
      screen.getByRole("button", { name: "Change the keys of Search records" }),
    );
    await userEvent.keyboard("gos");
    await waitFor(() => expect(line("search").textContent).toContain("GthenOthenS"));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ shortcutKeys: { search: "g o s" } }));
  });

  it("refuse keys another action uses", async () => {
    show({ shortcuts: true, shortcutKeys: { home: "g o h" } });
    await openKeys();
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
      await openKeys();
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
    await openKeys();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove the keys of Edit the record" }),
    );
    expect(line("edit").textContent).toContain("No keys");
    const home = screen.getByRole<HTMLButtonElement>("button", { name: "Remove the keys of Home" });
    expect(home.disabled).toBe(true);
  });

  it("lead to another tab", async () => {
    show({ shortcuts: true });
    await openKeys();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Add a tab" }), "Leads");
    await userEvent.keyboard("glk");
    await waitFor(() => expect(line("tab:Leads").textContent).toContain("GthenLthenK"));
  });
});
