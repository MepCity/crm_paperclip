// @vitest-environment jsdom
import type { FieldDefinition } from "@crm/core/records";
import type { LockingConfiguration } from "@crm/core/records/locking";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { LockingFormScreen, type LockingPageData, LockingScreen } from "./locking-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const field = (apiName: string, label: string): FieldDefinition => ({
  apiName,
  label,
  dataType: "text",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: false },
});
const configuration: LockingConfiguration = {
  manual: false,
  automatic: true,
  rules: [
    { id: "r1", name: "Signed", criteria: { field: "City", comparator: "equal", value: "Ankara" } },
  ],
  exemptProfiles: ["p1"],
  restrictedActions: ["edit", "send_email"],
  editableFields: ["Phone"],
};
const data = (stored: LockingConfiguration | null): LockingPageData => ({
  setup: {
    configuration: stored,
    actions: ["edit", "delete", "tags", "convert", "change_owner", "send_email"],
    fields: ["City", "Phone"],
  },
  fields: [field("City", "City"), field("Phone", "Phone"), field("Locked__s", "Locked")],
  users: [],
  names: {},
  profiles: [
    { id: "p1", name: "Auditors" },
    { id: "p2", name: "Sales" },
  ],
});
const show = (Screen: typeof LockingScreen, stored: LockingConfiguration | null) =>
  render(<Screen orgSlug="org-1" module="Leads" data={data(stored)} />);
function answer(status: number, body: unknown) {
  const fetch = vi.fn(
    async (_path: string, _init: RequestInit) =>
      new Response(status === 204 ? null : JSON.stringify(body), { status }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("LockingScreen", () => {
  it("invites to configure a module that has no locks yet", async () => {
    show(LockingScreen, null);
    expect(screen.getByText(/Records can be locked to restrict further changes/)).toBeDefined();
    expect(
      screen
        .getByRole("tab", { name: "Record Locking Configuration" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: "Configure Now" }));
    expect(navigation.push).toHaveBeenCalledWith(
      "/crm/org-1/settings/modules/Leads/locking-configuration/create",
    );
  });

  it("shows the configuration and deletes it after a question", async () => {
    show(LockingScreen, configuration);
    expect(screen.getByText("Signed")).toBeDefined();
    expect(screen.getByText("City is Ankara")).toBeDefined();
    expect(screen.getByText("All Profiles except: Auditors")).toBeDefined();
    expect(screen.getByText("Edit, Send Email")).toBeDefined();
    const fetch = answer(500, { code: "INTERNAL_ERROR", message: "no", details: {} });
    await userEvent.click(screen.getByRole("button", { name: "Delete Configuration" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, Delete" }));
    // A failure keeps the question open.
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Yes, Delete" })).toBeDefined();
    expect(fetch.mock.calls[0]?.[1].method).toBe("DELETE");
    answer(204, null);
    await userEvent.click(screen.getByRole("button", { name: "Yes, Delete" }));
    await waitFor(() => expect(navigation.refresh).toHaveBeenCalled());
  });
});

describe("LockingFormScreen", () => {
  it("starts with the defaults and saves a rule with everything chosen", async () => {
    const user = userEvent.setup();
    show(LockingFormScreen, null);
    const manual = screen.getByRole("switch", { name: /Manually/ }) as HTMLInputElement;
    const automatic = screen.getByRole("switch", { name: /Automatically/ }) as HTMLInputElement;
    expect([manual.checked, automatic.checked]).toEqual([true, false]);
    expect((screen.getByRole("radio", { name: "All Profiles" }) as HTMLInputElement).checked).toBe(
      true,
    );
    const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save().disabled).toBe(false);

    // Automatic locking opens the first rule at once, and cannot be saved without one.
    await user.click(automatic);
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Rule Name"), "Signed");
    expect(within(dialog).queryByRole("option", { name: "Locked" })).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText("Field 1"), "City");
    expect(
      (within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.type(within(dialog).getByLabelText("Value 1"), "Ankara");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(screen.getByText("City is Ankara")).toBeDefined();
    await user.click(screen.getByRole("checkbox", { name: /existing records/ }));

    await user.click(screen.getByRole("radio", { name: "All Profiles except:" }));
    expect(save().disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Select Profile" }));
    await user.click(screen.getByRole("option", { name: "Auditors" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Restricted actions" }));
    expect(screen.getByRole("group", { name: "Communication Actions" })).toBeDefined();
    await user.click(screen.getByRole("option", { name: "Delete" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Fields allowed to be edited" }));
    await user.click(screen.getByRole("option", { name: "Phone" }));
    await user.keyboard("{Escape}");

    const fetch = answer(200, configuration);
    await user.click(save());
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    const [path, init] = fetch.mock.calls[0] ?? [];
    expect(path).toBe("/crm/v2.2/settings/record_locking_configurations?module=Leads");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({
      manual: true,
      automatic: true,
      rules: [
        { name: "Signed", criteria: { field: "City", comparator: "equal", value: "Ankara" } },
      ],
      exemptProfiles: ["p1"],
      restrictedActions: ["edit", "delete"],
      editableFields: ["Phone"],
      applyToExisting: true,
    });
  });

  it("keeps the id of a changed rule and shows why a save was refused", async () => {
    const user = userEvent.setup();
    show(LockingFormScreen, configuration);
    await user.click(screen.getByRole("button", { name: "Edit the rule Signed" }));
    const name = within(screen.getByRole("dialog")).getByLabelText("Rule Name");
    await user.clear(name);
    await user.type(name, "Closed");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
    const fetch = answer(400, {
      code: "INVALID_DATA",
      message: "Not like this.",
      details: {},
      status: "error",
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body)).rules).toEqual([
      expect.objectContaining({ id: "r1", name: "Closed" }),
    ]);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("asks before leaving changes behind, in Turkish too", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider language="tr">
        <LockingFormScreen orgSlug="org-1" module="Leads" data={data(null)} />
      </LanguageProvider>,
    );
    await user.click(screen.getByRole("switch", { name: /El ile/ }));
    await user.click(screen.getByRole("button", { name: "İptal" }));
    const question = await screen.findByRole("alertdialog");
    expect(question.textContent).toContain("kaydetmediniz");
    await user.click(within(question).getByRole("button", { name: "Burada Kal" }));
    expect(navigation.push).not.toHaveBeenCalled();
  });
});
