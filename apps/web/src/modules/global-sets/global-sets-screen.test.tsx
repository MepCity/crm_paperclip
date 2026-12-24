import type { GlobalSetDetails, GlobalSetRow } from "@crm/core/records/global-set-service";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { GlobalSetsScreen } from "./global-sets-screen";

const { refresh, actions } = vi.hoisted(() => ({
  refresh: vi.fn(),
  actions: {
    loadGlobalSet: vi.fn(),
    loadValueImpact: vi.fn(),
    saveGlobalSet: vi.fn(async () => ({ status: "success" })),
    deleteGlobalSet: vi.fn(async () => ({ status: "success" })),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("./actions", () => actions);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const row = (id: string, name: string, extra: Partial<GlobalSetRow> = {}): GlobalSetRow => ({
  ...{ id, name, description: "", alphabetical: false, colors: false, revision: 0 },
  ...{ ready: false, usedIn: [], ...extra },
});
const stamp = {
  ...{ createdBy: "u1", createdTime: "2026-12-01T09:00:00.000Z" },
  ...{ modifiedBy: "u2", modifiedTime: "2026-12-02T09:00:00.000Z" },
};
const leads = {
  ...{ module: "Leads", label: "Leads" },
  fields: [{ id: "f1", label: "Region" }],
};
const region = row("Region", "Bölge", { ...stamp, revision: 3, usedIn: [leads] });
const sets = [
  row("Source__s", "Source", { ready: true }),
  row("Country__s", "Countries and States List", { ready: true }),
  row("States__s", "Countries and States List", { ready: true }),
  region,
  row("Unused", "Renkler"),
];
const option = (name: string) => ({ displayValue: name, storedValue: name });
const details: GlobalSetDetails = {
  ...region,
  values: [option("Ege"), option("Marmara")],
  unused: [option("Trakya")],
};
function show(language: "en" | "tr" = "en") {
  render(
    <LanguageProvider language={language}>
      <GlobalSetsScreen orgSlug="o" sets={sets} members={{ u1: "Ada", u2: "Can" }} />
    </LanguageProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("global sets", () => {
  it("are listed with who made them and the modules that use them", async () => {
    const user = show("tr");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[1]?.textContent).toContain("Ülkeler ve Eyaletler Listesi");
    const own = within(rows[2] as HTMLElement);
    expect(own.getByText(/^Ada, /)).toBeDefined();
    expect(own.getByText(/^Can, /)).toBeDefined();
    expect(own.getByRole("link").getAttribute("href")).toBe("/crm/o/settings/modules/Leads/fields");
    expect(button("Bölge ayarını sil")).toHaveProperty("disabled", true);
    await user.type(screen.getByRole("searchbox"), "BOLGE");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    await user.type(screen.getByRole("searchbox"), "zz");
    expect(screen.getByText("Aramanızla eşleşen genel ayar yok.")).toBeDefined();
  });

  it("are made from typed, predefined and pasted values", async () => {
    const user = show();
    await user.click(button("Create Global Set"));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert").textContent).toMatch(/name/i);
    await user.type(dialog.getByRole("textbox", { name: /Global Set Name/ }), "Priority");
    await user.clear(dialog.getByRole("textbox", { name: "Option 2" }));
    await user.click(button("Value settings"));
    await user.click(await screen.findByRole("menuitem", { name: "Add Options in Bulk" }));
    await user.type(
      screen.getByRole("textbox", { name: "Write every option on a line of its own." }),
      "Urgent{enter}option 1{enter}Later",
    );
    await user.click(button("Add options"));
    expect(screen.getByRole("status").textContent).toBe("2 added, 1 already in the list.");
    await user.click(screen.getByRole("radio", { name: "Alphabetical order" }));
    await user.click(button("Save"));
    expect(actions.saveGlobalSet).toHaveBeenCalledWith(
      "o",
      expect.objectContaining({
        ...{ name: "Priority", alphabetical: true, colors: false },
        values: [{ label: "Option 1" }, { label: "Urgent" }, { label: "Later" }],
      }),
      undefined,
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("ask what takes the place of a removed value that records hold", async () => {
    actions.loadGlobalSet.mockResolvedValue({ data: details });
    actions.loadValueImpact.mockResolvedValue({
      data: [{ value: "Ege", label: "Ege", records: 4, uses: [] }],
    });
    const user = show();
    await user.click(button("Edit Bölge"));
    await user.click(await screen.findByRole("button", { name: "Remove Ege" }));
    await user.click(button("Save"));
    const choice = await screen.findByRole("combobox", { name: /In place of Ege.*4 records/ });
    expect(button("Save")).toHaveProperty("disabled", true);
    expect(actions.saveGlobalSet).not.toHaveBeenCalled();
    await user.selectOptions(choice, "Marmara");
    await user.click(button("Save"));
    expect(actions.saveGlobalSet).toHaveBeenCalledWith(
      "o",
      expect.objectContaining({
        values: [{ value: "Marmara", label: "Marmara" }],
        unused: [
          { value: "Trakya", label: "Trakya" },
          { value: "Ege", label: "Ege" },
        ],
        replace: { Ege: "Marmara" },
      }),
      { id: "Region", revision: 3 },
    );
  });

  it("name the rules that hold a value", async () => {
    actions.loadGlobalSet.mockResolvedValue({ data: details });
    actions.loadValueImpact.mockResolvedValue({
      data: [
        {
          value: "Ege",
          label: "Ege",
          records: 0,
          uses: [{ kind: "workflow", name: "Ege kuralı" }],
        },
      ],
    });
    const user = show();
    await user.click(button("Edit Bölge"));
    await user.click(await screen.findByRole("button", { name: "Remove Ege" }));
    await user.click(button("Save"));
    expect((await screen.findByRole("alert")).textContent).toContain("Workflow rules: Ege kuralı");
    expect(button("Save")).toHaveProperty("disabled", true);
  });

  it("bring unused values back", async () => {
    actions.loadGlobalSet.mockResolvedValue({ data: details });
    const user = show();
    await user.click(button("Edit Bölge"));
    await user.click(await screen.findByRole("button", { name: "Value settings" }));
    await user.click(await screen.findByRole("menuitem", { name: "View Unused Values" }));
    await user.click(button("Add back Trakya"));
    expect(screen.getByRole("textbox", { name: "Option 3" })).toHaveProperty("value", "Trakya");
    expect(screen.getByText("There are no unused values.")).toBeDefined();
  });

  it("show the countries and the states in one dialog", async () => {
    actions.loadGlobalSet.mockImplementation(async (_org: string, id: string) => ({
      data: { ...details, id, usedIn: [], values: [option(id)] },
    }));
    const user = show();
    await user.click(button("Edit Countries and States List"));
    await user.selectOptions(await screen.findByRole("combobox"), "States");
    expect(await screen.findByDisplayValue("States__s")).toBeDefined();
  });
});
