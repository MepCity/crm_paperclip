import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DisplayProvider } from "@/components/display/display-provider";
import { KeyboardShortcuts } from "@/components/display/keyboard-shortcuts";
import { shellNav } from "@/components/shell/nav";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { apiFetch } from "@/lib/api/client/fetch";
import { STANDARD, withPatch } from "@/lib/display/model";
import { STICKY_NOTES_EVENT } from "@/modules/sticky-notes/events";
import { render } from "@/test/render";
import { CommandWindowTool } from "./command-window";
import { OFFERED } from "./entries";

const push = vi.hoisted(() => vi.fn());
const started = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  usePathname: () => "/crm/o/home",
  useRouter: () => ({ push }),
}));
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<object>()),
  apiFetch: vi.fn(),
}));
vi.mock("@/lib/api/client/hooks", () => ({
  useGlobalSearch: () => ({ data: undefined, isFetching: false, isError: false }),
}));
vi.mock("./run-command", () => ({ useCommandRunner: () => ({ run: started, question: null }) }));

const HELLO = "11111111-1111-4111-8111-111111111111";
let stored: Record<string, unknown>;
beforeEach(() => {
  stored = {
    shortcuts: true,
    recent: ["go:leads", "settings:gone"],
    commands: [{ id: HELLO, name: "Say hello", description: "Greets", keys: "gh" }],
    manages: false,
  };
  vi.mocked(apiFetch).mockImplementation(async (_org, _path, init) =>
    init?.method === "PUT" ? init.body : stored,
  );
});
afterEach(() => {
  OFFERED.everything = false;
  cleanup();
  vi.clearAllMocks();
});

const rights = {
  profile: { id: "p", name: "Standard", kind: "standard" },
  modules: { Leads: { view: true, create: false }, Deals: { view: false, create: false } },
  features: {},
  admin: { userManagement: true },
} as unknown as ClientPermissions;

function show(permissions: ClientPermissions | null = null, page = <p>Page</p>) {
  const onReminders = vi.fn();
  render(
    <PermissionsProvider permissions={permissions}>
      {page}
      <CommandWindowTool orgSlug="o" userId="u" config={shellNav} onReminders={onReminders} />
    </PermissionsProvider>,
  );
  return { onReminders };
}
const press = (...keys: string[]) => {
  for (const key of keys) fireEvent.keyDown(document.activeElement ?? document.body, { key });
};
const ready = () => waitFor(() => expect(apiFetch).toHaveBeenCalled()).then(() => {});
const optionNames = () => screen.queryAllByRole("option").map((option) => option.textContent);

test("offers the commands of the organization only, once something is typed", async () => {
  const user = userEvent.setup();
  show();
  await user.click(screen.getByRole("button", { name: "Commands" }));
  expect(screen.getByRole("dialog").textContent).toContain("Start typing a command");
  expect(optionNames()).toEqual([]);
  const field = screen.getByRole("combobox", { name: "Command" });
  await user.type(field, "leads");
  expect(optionNames()).toEqual([]);
  await user.clear(field);
  await user.type(field, "say{Enter}");
  await waitFor(() => expect(started).toHaveBeenCalledWith(HELLO, "/crm/o/home"));
});

test("C C opens the window, the keyboard finds and opens a page, and the focus stays in the field", async () => {
  OFFERED.everything = true;
  const user = userEvent.setup();
  show();
  await ready();
  await waitFor(() => {
    press("c", "C");
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });
  const field = screen.getByRole("combobox", { name: "Command" });
  expect(document.activeElement).toBe(field);
  // Recent ones that are gone are left out.
  const recent = screen.getByRole("group", { name: "Recent" });
  expect(
    within(recent)
      .getAllByRole("option")
      .map((one) => one.textContent),
  ).toEqual(["Leads"]);
  await user.type(field, "musteri aday");
  await user.keyboard("{ArrowDown}{ArrowUp}");
  const active = document.getElementById(field.getAttribute("aria-activedescendant") ?? "");
  expect(active?.getAttribute("aria-selected")).toBe("true");
  expect(active?.textContent).toBe("Leads");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(push).toHaveBeenCalledOnce());
  expect(push.mock.calls[0]?.[0]).toContain("/crm/o/tab/Leads");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(apiFetch).toHaveBeenCalledWith("o", "/crm/v2.2/command_window", {
    method: "PATCH",
    body: { used: "go:leads" },
  });
});

test("keys start a person's command, but not in a field, with a modifier or when switched off", async () => {
  show(null, <input aria-label="City" />);
  await waitFor(() => {
    press("g", "h");
    expect(started).toHaveBeenCalledWith(HELLO, "/crm/o/home");
  });
  started.mockClear();
  screen.getByLabelText("City").focus();
  press("g", "h", "c", "c");
  screen.getByLabelText("City").blur();
  fireEvent.keyDown(document.body, { key: "g", ctrlKey: true });
  press("h", "g", "x", "h");
  expect(started).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  cleanup();
  stored = { ...stored, shortcuts: false };
  vi.mocked(apiFetch).mockClear();
  show();
  await ready();
  press("c", "c", "g", "h");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(started).not.toHaveBeenCalled();
});

test("keys that choose in a closed list box do not open the window as well", async () => {
  show(
    null,
    <button type="button" aria-haspopup="listbox">
      City
    </button>,
  );
  await waitFor(() => {
    press("g", "h");
    expect(started).toHaveBeenCalled();
  });
  screen.getByRole("button", { name: "City" }).focus();
  press("c", "c");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("offers only what the person may open", async () => {
  OFFERED.everything = true;
  const user = userEvent.setup();
  show(rights);
  await user.click(screen.getByRole("button", { name: "Commands" }));
  const names = optionNames();
  expect(names).toContain("Leads");
  expect(names).not.toContain("Deals");
  expect(names).not.toContain("Create Lead");
  expect(names).not.toContain("Create Deal");
  expect(names).toContain("Create Contact");
  await user.type(screen.getByRole("combobox"), "workflow rules");
  expect(optionNames().filter((name) => name?.startsWith("Workflow Rules"))).toEqual([]);
  expect(screen.queryByRole("link", { name: "Manage commands" })).toBeNull();
});

test("starts what the bottom bar does and says when nothing is found", async () => {
  OFFERED.everything = true;
  const user = userEvent.setup();
  const asked = vi.fn();
  window.addEventListener(STICKY_NOTES_EVENT, asked);
  const { onReminders } = show();
  const open = () => user.click(screen.getByRole("button", { name: "Commands" }));
  await open();
  await user.type(screen.getByRole("combobox"), "qwerty");
  // Not while records are still being searched.
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toContain('Nothing found for "qwerty".'),
  );
  await user.clear(screen.getByRole("combobox"));
  await user.type(screen.getByRole("combobox"), "yapiskan not olustur{Enter}");
  await waitFor(() => expect(asked).toHaveBeenCalledOnce());
  await open();
  await user.click(screen.getByRole("option", { name: "Show the reminders" }));
  await waitFor(() => expect(onReminders).toHaveBeenCalledOnce());
  window.removeEventListener(STICKY_NOTES_EVENT, asked);
});

test("a person gives a command other keys and hears when they are taken", async () => {
  const user = userEvent.setup();
  show();
  await user.click(screen.getByRole("button", { name: "Commands" }));
  await user.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
  const keys = await screen.findByRole("textbox", { name: "Keys for Say hello" });
  expect((keys as HTMLInputElement).value).toBe("G H");
  await user.clear(keys);
  await user.type(keys, "sh");
  await user.click(screen.getByRole("button", { name: "Save the keys for Say hello" }));
  expect(await screen.findByText("Saved")).toBeTruthy();
  expect(apiFetch).toHaveBeenCalledWith("o", `/crm/v2.2/command_window/${HELLO}`, {
    method: "PUT",
    body: { keys: "sh" },
  });
  vi.mocked(apiFetch).mockRejectedValueOnce({ fieldErrors: { keys: ["Taken."] } });
  await user.type(keys, "x");
  await user.click(screen.getByRole("button", { name: "Save the keys for Say hello" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Taken.");
});

const pages = (shortcutKeys: Record<string, string> = {}, first = true) => {
  const own = <KeyboardShortcuts orgSlug="o" />;
  const commands = (
    <CommandWindowTool orgSlug="o" userId="u" config={shellNav} onReminders={() => {}} />
  );
  return render(
    <DisplayProvider
      userId="u"
      initial={withPatch(STANDARD, { shortcuts: true, shortcutKeys })}
      words={{ on: "On", off: "Off", required: "Required" }}
    >
      {first ? own : commands}
      {first ? commands : own}
    </DisplayProvider>,
  );
};

test.each([true, false])(
  "the shortcuts of the pages and of the commands work side by side (%s)",
  async (first) => {
    pages({ "tab:Tasks": "g h", "tab:Events": "g m" }, first);
    await ready();
    await waitFor(() => {
      press("g", "h");
      expect(started).toHaveBeenCalledWith(HELLO, "/crm/o/home");
    });
    push.mockClear();
    // The same keys: only the command runs. A shared first key: both reach their end.
    started.mockClear();
    press("g", "h");
    expect(started).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    press("g", "m");
    expect(push).toHaveBeenCalledTimes(1);
    expect(started).toHaveBeenCalledTimes(1);
    press("z", "h");
    expect(push).toHaveBeenLastCalledWith("/crm/o");
    press("c", "c");
    expect(await screen.findByRole("combobox", { name: "Command" })).toBeTruthy();
  },
);

test("a command does not get keys that a shortcut of the pages has", async () => {
  const user = userEvent.setup();
  pages();
  await user.click(screen.getByRole("button", { name: "Commands" }));
  await user.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
  const keys = await screen.findByRole("textbox", { name: "Keys for Say hello" });
  await user.clear(keys);
  await user.type(keys, "zh");
  await user.click(screen.getByRole("button", { name: "Save the keys for Say hello" }));
  expect((await screen.findByRole("alert")).textContent).toContain("“Home”");
});
