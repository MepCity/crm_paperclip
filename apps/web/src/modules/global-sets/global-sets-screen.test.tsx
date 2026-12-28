import type { GlobalSetDetails, GlobalSetRow } from "@crm/core/records/global-set-service";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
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
      <GlobalSetsScreen orgSlug="o" sets={sets} members={{ u1: "Creator", u2: "Editor" }} />
    </LanguageProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("global sets", () => {
  it("are listed with who made them and the modules that use them", async () => {
    actions.loadGlobalSet.mockResolvedValue({ data: details });
    const user = show("tr");
    expect(screen.getByRole("heading", { name: "Genel Ayarlar" })).toBeTruthy();
    expect(screen.getByRole("searchbox").getAttribute("placeholder")).toBe("Ara");
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Genel Ayar Adı",
      "İçinde Kullanılan",
      "Oluşturan:",
      "Değiştiren:",
    ]);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[1]?.textContent).toContain("Ülkeler ve Eyaletler Listesi");
    const own = within(rows[2] as HTMLElement);
    expect(
      own.getByText("Creator").closest("td")?.querySelector(".user-avatar-placeholder"),
    ).toBeTruthy();
    expect(own.getByText("Editor")).toBeDefined();
    expect(own.getByRole("link", { name: "Müşteri Adayları" }).getAttribute("href")).toBe(
      "/crm/o/settings/modules/Leads/fields",
    );
    const link = own.getByRole("link", { name: "Bölge" });
    link.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("textbox", { name: /Genel Ayar Adı/ });
    expect(button("Bölge ayarını sil")).toHaveProperty("disabled", true);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(link);
    await user.type(screen.getByRole("searchbox"), "BOLGE");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    await user.type(screen.getByRole("searchbox"), "zz");
    expect(screen.getByText("Aramanızla eşleşen genel ayar yok.")).toBeDefined();
  });

  it("deletes an unused set from its editor only after confirmation", async () => {
    actions.loadGlobalSet.mockResolvedValue({
      data: { ...details, id: "Unused", name: "Renkler", usedIn: [] },
    });
    const user = show();
    await user.click(screen.getByRole("link", { name: "Renkler" }));
    await user.click(await screen.findByRole("button", { name: "Delete Renkler" }));
    expect(actions.deleteGlobalSet).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete Global Set",
      }),
    );
    expect(actions.deleteGlobalSet).toHaveBeenCalledWith("o", "Unused", "Renkler");
    expect(refresh).toHaveBeenCalled();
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
    await user.click(screen.getByRole("link", { name: "Bölge" }));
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
    await user.click(screen.getByRole("link", { name: "Bölge" }));
    await user.click(await screen.findByRole("button", { name: "Remove Ege" }));
    await user.click(button("Save"));
    expect((await screen.findByRole("alert")).textContent).toContain("Workflow rules: Ege kuralı");
    expect(button("Save")).toHaveProperty("disabled", true);
  });

  it("bring unused values back", async () => {
    actions.loadGlobalSet.mockResolvedValue({ data: details });
    const user = show();
    await user.click(screen.getByRole("link", { name: "Bölge" }));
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
    await user.click(screen.getByRole("link", { name: "Countries and States List" }));
    await user.selectOptions(await screen.findByRole("combobox"), "States");
    expect(await screen.findByDisplayValue("States__s")).toBeDefined();
  });

  it("adds a row on Enter, splits multi-line paste in place, and refuses overlong bulk values", async () => {
    const user = show("tr");
    await user.click(button("Genel Ayar Oluştur"));
    const first = screen.getByRole("textbox", { name: "Seçenek 1" });
    first.focus();
    await user.keyboard("{Enter}");
    expect(actions.saveGlobalSet).not.toHaveBeenCalled();
    const second = screen.getByRole("textbox", { name: "Seçenek 2" });
    expect(document.activeElement).toBe(second);

    fireEvent.paste(second, {
      clipboardData: { getData: () => "Marmara\nEge\nSeçenek 1" },
    });
    expect(screen.getByRole("status").textContent).toBe(
      "2 seçenek eklendi, 1 seçenek zaten listede.",
    );
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Seçenek \d+$/ })
        .map((el) => el.value),
    ).toEqual(["Seçenek 1", "Marmara", "Ege", "Seçenek 2"]);

    await user.click(button("Değer ayarları"));
    await user.click(await screen.findByRole("menuitem", { name: "Toplu Seçenek Ekle" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Her seçeneği ayrı bir satıra yazın." }), {
      target: { value: "a".repeat(121) },
    });
    await user.click(button("Seçenekleri ekle"));
    expect(screen.getByRole("alert").textContent).toBe("Her değer en fazla 120 karakter olabilir.");
  });
});
