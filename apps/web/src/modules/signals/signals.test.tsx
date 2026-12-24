import type { SignalDefinition, SignalSetting, SignalView } from "@crm/core/signals/model";
import { BUILT_IN_SIGNALS, enabledAtFirst } from "@crm/core/signals/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { RecordInteractions } from "./record-interactions";
import { SignalChoices } from "./signal-choices";
import { SignalsScreen } from "./signals-screen";

const { actions, apiFetch } = vi.hoisted(() => ({
  actions: {
    saveSignalSettings: vi.fn(),
    saveSignalDefinition: vi.fn(),
    removeSignalDefinition: vi.fn(),
  },
  apiFetch: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("./actions", () => actions);
vi.mock("@/lib/api/client/fetch", () => ({ apiFetch }));

beforeEach(() => {
  for (const mock of [...Object.values(actions), apiFetch]) mock.mockReset();
});
afterEach(cleanup);

const shop: SignalDefinition = {
  id: "d1",
  label: "Order placed",
  service: "Shop",
  namespace: "shop.order_placed",
  hasIcon: false,
  createdAt: "2026-12-23T00:00:00Z",
};
const settings: SignalSetting[] = [
  ...BUILT_IN_SIGNALS.map((source) => ({
    source,
    enabled: enabledAtFirst(source),
    alsoNotify: [],
  })),
  { source: "custom:d1", enabled: true, alsoNotify: [] },
];
const show = (current: SignalSetting[] = settings, ours: SignalView["source"][] = []) =>
  render(
    <SignalsScreen
      orgSlug="acme"
      settings={current}
      ours={ours}
      definitions={[shop]}
      people={{
        users: [{ id: "u1", name: "Ayşe" }],
        roles: [{ id: "r1", name: "Boss" }],
        groups: [],
      }}
    />,
  );

test("lists the services and says which signals cannot be had here", async () => {
  show();
  expect(screen.getByText("shop.order_placed")).toBeTruthy();
  const row = screen.getByRole("row", { name: /^Email Insights/ });
  expect(within(row).getAllByText("Not available")).toHaveLength(3);
  for (const box of within(row).getAllByRole("checkbox"))
    expect((box as HTMLInputElement).disabled).toBe(true);
  // Signals only we have are listed where the organization has had them on.
  expect(screen.queryByRole("row", { name: /^Portals/ })).toBeNull();
  await userEvent.type(screen.getByRole("searchbox"), "call");
  expect(screen.getByRole("checkbox", { name: "Call: Missed" })).toBeTruthy();
  expect(screen.queryByText("shop.order_placed")).toBeNull();
});

test("saves what is on and who hears of it, and nothing before a change", async () => {
  const user = userEvent.setup();
  actions.saveSignalSettings.mockResolvedValue({ ok: true, value: null });
  show();
  const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save().disabled).toBe(true);
  await user.click(screen.getByRole("checkbox", { name: "Support: New comment on a case" }));
  await user.click(save());
  await waitFor(() => expect(actions.saveSignalSettings).toHaveBeenCalled());
  const [, sent] = actions.saveSignalSettings.mock.calls[0] ?? [];
  expect(sent).toHaveLength(settings.length);
  expect(sent).toContainEqual({
    source: "case_commented",
    enabled: true,
    alsoNotify: [],
  });
});

test("a signal of our own that was switched off can be switched on again", async () => {
  const user = userEvent.setup();
  actions.saveSignalSettings.mockResolvedValue({ ok: true, value: null });
  show(settings, ["portal_added"]);
  const row = within(screen.getByRole("row", { name: /^Portals/ }));
  expect(row.getAllByRole("checkbox")).toHaveLength(1);
  expect((row.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  await user.click(row.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(actions.saveSignalSettings).toHaveBeenCalled());
  expect(actions.saveSignalSettings.mock.calls[0]?.[1]).toContainEqual({
    source: "portal_added",
    enabled: true,
    alsoNotify: [],
  });
});

test("keeps the receivers and the signals of our own that an organization already uses", async () => {
  const user = userEvent.setup();
  actions.saveSignalSettings.mockResolvedValue({ ok: true, value: null });
  show(
    settings.map((one) =>
      one.source === "note_added"
        ? { ...one, enabled: true, alsoNotify: [{ kind: "role", id: "r1" }] }
        : one,
    ),
    ["note_added"],
  );
  expect(screen.getByRole("checkbox", { name: "Notes: New note" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Receivers of New note" }));
  await user.selectOptions(screen.getByRole("combobox"), "Ayşe");
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(actions.saveSignalSettings).toHaveBeenCalled());
  expect(actions.saveSignalSettings.mock.calls[0]?.[1]).toContainEqual({
    source: "note_added",
    enabled: true,
    alsoNotify: [
      { kind: "role", id: "r1" },
      { kind: "user", id: "u1" },
    ],
  });
});

test("creates a signal and shows what the server refuses", async () => {
  const user = userEvent.setup();
  actions.saveSignalDefinition.mockResolvedValue({
    ok: false,
    message: null,
    fields: { label: ["taken"] },
  });
  show();
  await user.click(screen.getByRole("button", { name: "Create New Signal" }));
  const create = screen.getByRole("button", { name: "Create" }) as HTMLButtonElement;
  expect(create.disabled).toBe(true);
  await user.type(screen.getByRole("textbox", { name: "Label" }), "Order placed");
  await user.type(screen.getByRole("textbox", { name: "Service" }), "Shop");
  await user.upload(
    screen.getByLabelText("Signal Icon"),
    new File(["x"], "a.png", { type: "image/png" }),
  );
  await waitFor(() => expect(create.disabled).toBe(false));
  await user.click(create);
  expect((await screen.findByRole("alert")).textContent).toContain("Label: this name is already");
  expect(actions.saveSignalDefinition).toHaveBeenCalledWith(
    "acme",
    { label: "Order placed", service: "Shop", icon: "data:image/png;base64,eA==" },
    undefined,
  );
});

const signal = (id: string, source: SignalView["source"], more = {}): SignalView => ({
  id,
  source,
  custom: null,
  record: { module: "Contacts", id: "1", name: "Ada" },
  cause: null,
  subject: "",
  message: "",
  actions: [],
  raisedAt: "2026-12-23T06:00:00.000Z",
  ...more,
});

test("shows the signals of a record, sorted into signals and follow-ups", async () => {
  const user = userEvent.setup();
  apiFetch.mockResolvedValue({
    signals: [
      signal("s1", "custom:d1", {
        custom: { label: "Order placed", service: "Shop", hasIcon: false },
        subject: "New order",
        message: "*Three* <b>items</b>",
        actions: [
          { type: "link", open_in: "tab", display_name: "Open order", url: "https://shop.test/1" },
        ],
      }),
      signal("s2", "cadence_finished"),
    ],
    nextCursor: null,
  });
  render(<RecordInteractions orgSlug="acme" module="Contacts" recordId="1" />);
  expect((await screen.findByText("Three")).tagName).toBe("STRONG");
  expect(screen.getByText(/<b>items<\/b>/)).toBeTruthy();
  const link = screen.getByRole("link", { name: "Open order" });
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  await user.selectOptions(screen.getByRole("combobox"), "Follow-ups");
  expect(screen.queryByText("Order placed")).toBeNull();
  expect(screen.getByText("Cadence finished")).toBeTruthy();
});

test("says that a record has no signals and that they could not be loaded", async () => {
  apiFetch.mockResolvedValueOnce({ signals: [], nextCursor: null });
  render(<RecordInteractions orgSlug="acme" module="Leads" recordId="1" />);
  expect(await screen.findByText("No interactions yet")).toBeTruthy();
  cleanup();
  apiFetch.mockRejectedValueOnce(new Error("x"));
  render(<RecordInteractions orgSlug="acme" module="Leads" recordId="1" />);
  expect((await screen.findByRole("alert")).textContent).toBe("Signals could not be loaded.");
});

test("keeps what a person does not want to hear of", async () => {
  const user = userEvent.setup();
  apiFetch.mockResolvedValue({
    signals: [
      { source: "call_missed", custom: null, muted: false },
      { source: "case_created", custom: null, muted: true },
    ],
  });
  const done = vi.fn();
  render(<SignalChoices orgSlug="acme" onDone={done} />);
  await user.click(await screen.findByRole("checkbox", { name: "Call: Missed call" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(apiFetch).toHaveBeenLastCalledWith("acme", "/crm/v2.2/signals/preferences", {
    method: "PUT",
    body: { muted: ["call_missed", "case_created"] },
  });
});
