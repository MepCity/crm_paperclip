// @vitest-environment jsdom
import { ValidationError } from "@crm/core/errors";
import type { Kiosk, KioskDefinition } from "@crm/core/kiosks/model";
import type { FieldDefinition } from "@crm/core/records";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { KioskEditor } from "./kiosk-editor";
import { KioskList, type ListedKiosk } from "./kiosk-list";
import { RecordKiosks } from "./offered-kiosks";
import * as api from "./run-api";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  actions: {
    loadKioskFields: vi.fn(),
    createKiosk: vi.fn(),
    saveKioskDraft: vi.fn(),
    publishKiosk: vi.fn(),
    discardKioskDraft: vi.fn(),
    setKioskEnabled: vi.fn(),
    copyKiosk: vi.fn(),
    deleteKiosk: vi.fn(),
    placeKiosk: vi.fn(),
    removeKioskPlace: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);
vi.mock("./run-api", () => ({
  startKiosk: vi.fn(),
  fetchKioskRun: vi.fn(),
  answerKiosk: vi.fn(),
  leaveKiosk: vi.fn(),
  fetchOfferedKiosks: vi.fn(),
}));
vi.mock("@/lib/api/client/hooks", async (original) => ({
  ...(await original<object>()),
  useUsers: () => ({ data: [] }),
  useUserNames: () => ({}),
}));
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const field = (apiName: string, more: Partial<FieldDefinition> = {}) =>
  ({
    apiName,
    label: apiName.replaceAll("_", " "),
    dataType: "text",
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    custom: false,
    views: { view: true, create: true, edit: true, quickCreate: true },
    ...more,
  }) as FieldDefinition;
const stamps = {
  createdBy: "u1",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "u1",
  updatedAt: "2026-12-01T09:00:00.000Z",
};
const kiosk = (more: Partial<Kiosk> = {}): Kiosk =>
  ({
    id: "k1",
    name: "Big leads",
    apiName: "Big_leads",
    description: "",
    module: null,
    enabled: false,
    draft: null,
    published: null,
    revision: 4,
    ...stamps,
    ...more,
  }) as Kiosk;

describe("list", () => {
  const row = (more: Partial<ListedKiosk> = {}): ListedKiosk =>
    ({
      ...kiosk({ enabled: true }),
      published: true,
      uses: [{ kind: "record", title: "Check size" }],
      ...more,
    }) as ListedKiosk;
  const show = (kiosks: ListedKiosk[]) =>
    render(<KioskList orgSlug="acme" kiosks={kiosks} members={[{ id: "u1", name: "Ada" }]} />);

  it("invites to create the first kiosk with an illustration, green Get Started button and focus return", async () => {
    actions.createKiosk.mockResolvedValue({
      ok: false,
      message: "Check the kiosk.",
      fields: { apiName: ["Already used."] },
    });
    const user = userEvent.setup();
    show([]);
    const section = screen.getByRole("region", { name: "Kiosk Studio" });
    expect(section.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    const begin = screen.getByRole("button", { name: "Get Started" });
    expect(begin.className).toContain("bg-success!");

    await user.click(begin);
    expect(screen.getByRole("dialog", { name: "Create Kiosk" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(begin));

    await user.click(begin);
    await user.type(screen.getByLabelText("Kiosk Name *"), "Büyük müşteri");
    expect(screen.getByLabelText("Unified API Name *")).toHaveProperty("value", "Buyuk_musteri");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/Already used/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    actions.createKiosk.mockResolvedValue({ ok: true, value: "k9" });
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/kiosk/k9"));
    expect(actions.createKiosk).toHaveBeenLastCalledWith("acme", {
      name: "Büyük müşteri",
      apiName: "Buyuk_musteri",
      description: "",
      module: null,
    });
  });

  it("switches off, copies, and says why a used kiosk stays", async () => {
    actions.setKioskEnabled.mockResolvedValue({ ok: true, value: null });
    actions.copyKiosk.mockResolvedValue({ ok: true, value: "k2" });
    actions.deleteKiosk.mockResolvedValue({ ok: false, message: "Still used by: Check size." });
    show([row()]);
    expect(screen.getByText("Record page: Check size")).toBeTruthy();
    await userEvent.click(screen.getByRole("switch", { name: "Big leads is switched on" }));
    expect(actions.setKioskEnabled).toHaveBeenCalledWith("acme", "k1", false);
    await userEvent.click(screen.getByRole("button", { name: "Copy Big leads" }));
    expect(actions.copyKiosk).toHaveBeenCalledWith("acme", "k1", "Big leads copy");
    await userEvent.click(screen.getByRole("button", { name: "Delete Big leads" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Still used by: Check size.")).toBeTruthy();
  });

  it("offers no switch for a kiosk that was never published", () => {
    show([row({ published: false, enabled: false, uses: [] })]);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("Nowhere yet")).toBeTruthy();
  });
});

describe("builder", () => {
  const show = (more: Partial<Kiosk> = {}) =>
    wrap(
      <KioskEditor
        orgSlug="acme"
        kiosk={kiosk({ module: "Leads", ...more })}
        places={[]}
        fields={{ Leads: [field("Last_Name", { required: true }), field("City")] }}
        users={[{ id: "u1", name: "Ada" }]}
        profiles={[{ id: "s", name: "Standard" }]}
      />,
    );
  const panel = () => within(screen.getByRole("complementary"));

  it("builds a screen and an action joined to it, and publishes both", async () => {
    actions.publishKiosk.mockResolvedValue({
      ok: false,
      message: "The kiosk is not complete.",
      fields: { "elements.action1.City": ["reference"] },
    });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Add screen" }));
    await userEvent.selectOptions(panel().getByLabelText("+ Add to the screen"), "input");
    await userEvent.clear(panel().getByLabelText("Label"));
    await userEvent.type(panel().getByLabelText("Label"), "Where");
    await userEvent.click(screen.getByRole("button", { name: "Add action" }));
    const what = panel().getByLabelText("What to do");
    for (const later of ["Email notification", "Function", "Convert"])
      expect(
        within(what).getByRole("option", { name: new RegExp(`^${later} \\(not available yet`) }),
      ).toHaveProperty("disabled", true);
    await userEvent.selectOptions(what, "update");
    await userEvent.selectOptions(panel().getByLabelText("+ Add field"), "City");
    await userEvent.selectOptions(panel().getByLabelText("City: comes from"), "ref");
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));

    const [org, id, revision, input] = actions.publishKiosk.mock.calls[0] ?? [];
    expect([org, id, revision]).toEqual(["acme", "k1", 4]);
    expect(input.definition).toMatchObject({
      start: "screen1",
      elements: [
        { items: [{ kind: "input", label: "Where" }], buttons: [{ next: "action1" }] },
        { action: { kind: "update", target: "current", fields: [{ field: "City" }] } },
      ],
    });
    expect(
      await screen.findByText("Action 1, City: uses a value the kiosk does not have"),
    ).toBeTruthy();
  });

  it("warns that a trial is real and saves the drawing before it", async () => {
    actions.saveKioskDraft.mockResolvedValue({ ok: false, message: "Somebody changed it." });
    show({ module: null });
    expect(screen.getByRole("button", { name: "Test Run" })).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByRole("button", { name: "Add screen" }));
    await userEvent.click(screen.getByRole("button", { name: "Test Run" }));
    expect(screen.getByText(/The actions are real/)).toBeTruthy();
    expect(actions.saveKioskDraft).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Run with Real Actions" }));
    expect(await screen.findByText("Somebody changed it.")).toBeTruthy();
    expect(api.startKiosk).not.toHaveBeenCalled();
  });

  it("gives a published kiosk its place", async () => {
    const definition: KioskDefinition = { start: null, elements: [] };
    actions.placeKiosk.mockResolvedValue({
      ok: true,
      value: [
        { id: "p1", kioskId: "k1", kind: "record", title: "Big leads", profileIds: ["s"] } as never,
      ],
    });
    show({ enabled: true, published: definition });
    await userEvent.click(screen.getByRole("button", { name: "Show It There" }));
    expect(actions.placeKiosk).toHaveBeenCalledWith("acme", "k1", {
      kind: "record",
      title: "Big leads",
      profileIds: ["s"],
    });
    expect(await screen.findByRole("button", { name: "Take It Away" })).toBeTruthy();
  });
});

describe("run", () => {
  const view = (more: Partial<api.KioskRunView> = {}): api.KioskRunView => ({
    id: "r1",
    kiosk: "Big leads",
    test: false,
    status: "waiting",
    step: 1,
    round: null,
    links: [],
    log: [],
    failure: null,
    page: {
      kind: "screen",
      title: "Size",
      items: [
        { kind: "text", id: "text1", text: "Ask Ada" },
        {
          kind: "input",
          id: "input1",
          field: field("input1", { label: "Size", required: true }),
          value: null,
        },
      ],
      buttons: [{ id: "button1", label: "Go on", style: "primary" }],
    },
    ...more,
  });
  const show = async () => {
    vi.mocked(api.fetchOfferedKiosks).mockResolvedValue([
      { id: "p1", title: "Check size", description: "" },
    ]);
    wrap(<RecordKiosks orgSlug="acme" module="Leads" recordId="7" />);
    await userEvent.click(await screen.findByRole("button", { name: "Check size" }));
    return within(await screen.findByRole("dialog", { name: "Check size" }));
  };

  it("sends one answer for a double click and tells what was done", async () => {
    vi.mocked(api.startKiosk).mockResolvedValue({ run: view() });
    const dialog = await show();
    expect(api.startKiosk).toHaveBeenCalledWith("acme", {
      from: { kind: "place", id: "p1" },
      record: { module: "Leads", recordId: "7" },
      fresh: false,
    });
    await userEvent.click(dialog.getByRole("button", { name: "Go on" }));
    expect(dialog.getByText(/cannot be empty/)).toBeTruthy();
    expect(api.answerKiosk).not.toHaveBeenCalled();
    await userEvent.type(dialog.getByRole("textbox", { name: /Size/ }), "250");
    vi.mocked(api.answerKiosk).mockResolvedValue(
      view({
        status: "stopped",
        page: null,
        log: [
          { element: "Tag it", state: "done" },
          { element: "Write it", state: "failed" },
        ] as api.KioskLogEntry[],
        failure: { message: "The record is gone." } as never,
      }),
    );
    await userEvent.dblClick(dialog.getByRole("button", { name: "Go on" }));
    expect(await dialog.findByText("The record is gone.")).toBeTruthy();
    expect(dialog.getByText("Tag it: done")).toBeTruthy();
    expect(dialog.getByText("Write it: failed")).toBeTruthy();
    expect(api.answerKiosk).toHaveBeenCalledTimes(1);
    expect(api.answerKiosk).toHaveBeenCalledWith("acme", "r1", {
      step: 1,
      button: "button1",
      values: { input1: "250" },
      chosen: {},
    });
  });

  it("shows the server's word beside the field", async () => {
    vi.mocked(api.startKiosk).mockResolvedValue({ run: view() });
    vi.mocked(api.answerKiosk).mockRejectedValue(new ValidationError({ input1: ["Too small."] }));
    const dialog = await show();
    await userEvent.type(dialog.getByRole("textbox", { name: /Size/ }), "1");
    await userEvent.click(dialog.getByRole("button", { name: "Go on" }));
    expect(await dialog.findByText("Too small.")).toBeTruthy();
  });

  it("asks whether to go on with an unfinished run, and before closing one", async () => {
    vi.mocked(api.startKiosk).mockResolvedValue({ unfinished: { id: "r1" } } as api.KioskStart);
    vi.mocked(api.leaveKiosk).mockResolvedValue(undefined);
    vi.mocked(api.fetchKioskRun).mockResolvedValue(view({ test: true }));
    const dialog = await show();
    await userEvent.click(dialog.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/Test run: the actions are real/)).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.leaveKiosk).toHaveBeenCalledWith("acme", "r1");
  });
});
