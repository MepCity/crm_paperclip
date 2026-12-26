// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { MadeModulesProvider } from "@/lib/made-modules-context";
import { FieldsScreen } from "./fields-screen";

const refresh = vi.fn();
const sets = vi.hoisted(() => ({ loadJoinImpact: vi.fn(), createSetFromField: vi.fn() }));
vi.mock("../global-sets/actions", () => sets);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});
const rows = [
  { apiName: "Last_Name", label: "Last Name", dataType: "Single Line", custom: false },
  { apiName: "Email", label: "Email", dataType: "Email", custom: false },
];

describe("FieldsScreen", () => {
  it("lists fields, filters by label or type, and keeps writes disabled", async () => {
    render(<FieldsScreen orgSlug="o" module="Leads" rows={rows} />);
    expect(screen.getByRole("heading", { name: "Leads" })).toBeDefined();
    expect(screen.getByRole("columnheader", { name: "Custom Field" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Fields" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Layouts" }).getAttribute("href")).toBe(
      "/crm/o/settings/modules/Leads/layouts",
    );
    expect(screen.getByRole("button", { name: "Create and Edit Fields" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByRole("link", { name: "Back to Modules" }).getAttribute("href")).toBe(
      "/crm/o/settings/modules",
    );
    const tableRows = screen.getAllByRole("row").slice(1);
    expect(tableRows[0]?.textContent).toContain("Email");
    expect(tableRows[1]?.textContent).toContain("Last Name");
    expect(screen.getByRole("tab", { name: "Field Listing" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search Fields or Data Types" }),
      "email",
    );
    expect(screen.getAllByRole("row")).toHaveLength(2);
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search Fields or Data Types" }));
    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search Fields or Data Types" }),
      "zzz",
    );
    expect(screen.getByText("No fields found")).toBeDefined();
  });

  it("renders with Contacts module heading and sidebar active state", () => {
    render(<FieldsScreen orgSlug="test-org" module="Contacts" rows={rows} />);
    expect(screen.getByRole("heading", { name: "Contacts" })).toBeDefined();
    const nav = screen.getByRole("navigation", { name: "Modules" });
    const current = nav.querySelector('[aria-current="page"]');
    expect(current?.textContent).toBe("Contacts");
    expect(screen.getByRole("tab", { name: "Layouts" }).getAttribute("href")).toBe(
      "/crm/test-org/settings/modules/Contacts/layouts",
    );
  });

  describe("editor", () => {
    const layout = {
      id: "layout:Leads",
      label: "Standard",
      isDefault: true,
      sections: [{ id: "s", label: "S", columnCount: 2, columns: [["f1"], []], fields: ["f1"] }],
    };
    const field = {
      ...{ id: "f1", apiName: "Custom_A", label: "Custom A", dataType: "text" as const },
      ...{ required: false, readOnly: false, unique: false, massUpdate: true, maxLength: 80 },
      views: { view: true, create: true, edit: true, quickCreate: false },
      lifecycle: "active" as const,
    };
    const editor = { revision: "r1", layout, fields: [field], retired: [] };
    const editRows = [
      { id: "f1", apiName: "Custom_A", label: "Custom A", dataType: "Single Line", custom: true },
    ];

    it("requires confirmation before disabling tracking and explains the permanent deletion", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      const tracked = {
        ...field,
        dataType: "picklist" as const,
        picklist: [{ displayValue: "Açık", storedValue: "open" }],
        historyTracking: { enabled: true, label: "Custom A Geçmişi", fields: [] },
      };
      render(
        <LanguageProvider language="tr">
          <FieldsScreen
            orgSlug="o"
            module="Leads"
            rows={editRows}
            editor={{ ...editor, fields: [tracked] }}
          />
        </LanguageProvider>,
      );
      await userEvent.click(
        screen.getByRole("button", { name: /Custom A.*düzenle|düzenle.*Custom A/i }),
      );
      const checkbox = screen.getByRole("checkbox", {
        name: "Seçim listesi değerleri için geçmiş izlemeyi etkinleştir",
      });
      expect(checkbox).toHaveProperty("checked", true);
      expect(screen.getByRole("textbox", { name: "İlgili liste adı" })).toHaveProperty(
        "value",
        "Custom A Geçmişi",
      );
      await userEvent.click(checkbox);
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(fetchMock).not.toHaveBeenCalled();
      const dialog = screen.getByRole("alertdialog");
      expect(within(dialog).getByText(/geçmiş kayıtlarını kalıcı olarak siler/)).toBeDefined();
      await userEvent.click(within(dialog).getByRole("button", { name: "Kaydet" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    });

    it("offers no hidden module as the target of a lookup or the source of a rollup", async () => {
      const link = {
        ...{ ...field, id: "f2", apiName: "Yard", label: "Yard", dataType: "lookup" as const },
        lookup: { module: "Leads" },
      };
      const related = ["Contacts", "CustomModule2"].map((module) => ({
        ...{ module, links: ["Yard"], fields: [link] },
      }));
      render(
        <MadeModulesProvider
          modules={[
            { apiName: "CustomModule1", singular: "Project", plural: "Projects", hidden: false },
            { apiName: "CustomModule2", singular: "Yard", plural: "Yards", hidden: true },
          ]}
        >
          <FieldsScreen
            orgSlug="o"
            module="Leads"
            rows={editRows}
            editor={{ ...editor, related }}
          />
        </MadeModulesProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Create and Edit Fields" }));
      const values = () => screen.getAllByRole<HTMLOptionElement>("option").map((o) => o.value);
      await userEvent.selectOptions(screen.getByLabelText("Data type"), "Lookup");
      expect(values()).toContain("CustomModule1");
      expect(values()).not.toContain("CustomModule2");
      await userEvent.selectOptions(screen.getByLabelText("Data type"), "Rollup Summary");
      expect(values()).toContain("Contacts.Yard");
      expect(values()).not.toContain("CustomModule2.Yard");
    });

    it.each([
      ["en", "Create and Edit Fields", "Address", "Data type", "Field label", "Save"],
      ["tr", "Alanları Oluştur ve Düzenle", "Adres", "Veri türü", "Alan etiketi", "Kaydet"],
    ] as const)("adds an address in %s", async (language, open, address, type, label, save) => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      render(
        <LanguageProvider language={language}>
          <FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />
        </LanguageProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: open }));
      const dialog = screen.getByRole("dialog");
      await userEvent.selectOptions(
        within(dialog).getByLabelText(type),
        within(dialog).getByRole("option", { name: address }),
      );
      expect(within(dialog).getAllByRole("checkbox")).toHaveLength(1);
      await userEvent.type(within(dialog).getByLabelText(label), "Site");
      await userEvent.click(within(dialog).getByRole("button", { name: save }));
      const [, request] = (fetchMock.mock.calls[0] ?? []) as unknown as [string, RequestInit];
      expect(JSON.parse(String(request.body))).toMatchObject({
        expectedRevision: "r1",
        command: {
          type: "field.create",
          field: {
            apiName: "Site",
            dataType: "address",
            unique: false,
            views: { quickCreate: false },
          },
          layout: { sections: [{ fields: ["f1", "Site"] }] },
        },
      });
    });

    it("offers every type it can add and sends a revisioned create command", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />);
      await userEvent.click(screen.getByRole("button", { name: "Create and Edit Fields" }));
      const options = screen.getAllByRole("option").map((o) => o.textContent);
      for (const type of [
        "Single Line",
        "Percent",
        "Pick List",
        "Lookup",
        "User",
        "Auto Number",
        "Formula",
      ])
        expect(options).toContain(type);
      await userEvent.type(screen.getByLabelText("Field label"), "Fax Note");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
      const [url, init] = calls[0] as [string, RequestInit];
      expect(url).toBe("/crm/v2.2/settings/fields?module=Leads");
      const body = JSON.parse(String(init.body));
      expect(body.expectedRevision).toBe("r1");
      expect(body.command).toMatchObject({ type: "field.create", field: { apiName: "Fax_Note" } });
      expect(refresh).toHaveBeenCalled();
    });

    it.each([true, false])("offers the health mark while its settings are on: %s", async (on) => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      const data = { ...editor, health: on };
      render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={data} />);
      await userEvent.click(screen.getByRole("button", { name: "Create and Edit Fields" }));
      const mark = screen.queryByRole("checkbox", { name: "Personal health data" });
      expect(mark !== null).toBe(on);
      if (!mark) return;
      await userEvent.type(screen.getByLabelText("Field label"), "Pulse");
      await userEvent.click(mark);
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      const [, init] = (fetchMock.mock.calls as unknown as [string, RequestInit][])[0] ?? [];
      expect(JSON.parse(String(init?.body)).command.field).toMatchObject({ health: true });
    });

    it("keeps entered values and offers refresh on a stale revision", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({ code: "SCHEMA_REVISION_MISMATCH", message: "x" }, { status: 409 }),
        ),
      );
      render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />);
      await userEvent.click(screen.getByRole("button", { name: "Edit Custom A" }));
      await userEvent.type(screen.getByLabelText("Field label"), " X");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("alert").textContent).toContain("Refresh");
      expect((screen.getByLabelText("Field label") as HTMLInputElement).value).toBe("Custom A X");
      await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
      expect(refresh).toHaveBeenCalled();
    });

    it("says why when a required field is rejected", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json(
            {
              code: "INVALID_DATA",
              message: "A required field has to be in a section of the layout.",
            },
            { status: 400 },
          ),
        ),
      );
      render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />);
      await userEvent.click(screen.getByRole("button", { name: "Edit Custom A" }));
      await userEvent.click(screen.getByLabelText("Required"));
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("alert").textContent).toContain(
        "A required field has to be in a section of the layout.",
      );
    });

    it("says a refusal in the user's language", async () => {
      // The server words the reason; the page shows it as it comes.
      const message = 'Kayıtlar hâlâ "Kuzey" seçeneğini kullanıyor.';
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ code: "INVALID_DATA", message }, { status: 400 })),
      );
      render(
        <LanguageProvider language="tr">
          <FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />
        </LanguageProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Custom A alanını düzenle" }));
      await userEvent.type(screen.getByLabelText("Alan etiketi"), " X");
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(screen.getByRole("alert").textContent).toBe(message);
    });

    it("adds a pick list and a decimal in Turkish, with ordered options and a default", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      const sent = (index: number) => {
        const call = fetchMock.mock.calls[index] as unknown as [string, RequestInit];
        return JSON.parse(String(call[1].body)).command.field;
      };
      render(
        <LanguageProvider language="tr">
          <FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />
        </LanguageProvider>,
      );
      const add = () => userEvent.click(screen.getByRole("button", { name: /Alan.*Düzenle/ }));
      await add();
      await userEvent.selectOptions(screen.getByLabelText("Veri türü"), "Seçim Listesi");
      await userEvent.type(screen.getByLabelText("Alan etiketi"), "Bölge");
      await userEvent.type(screen.getByLabelText("Seçenek 1"), "Kuzey");
      await userEvent.type(screen.getByLabelText("Seçenek 2"), "Güney");
      await userEvent.click(screen.getByRole("button", { name: "Güney seçeneğini yukarı taşı" }));
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(sent(0)).toMatchObject({
        apiName: "Bolge",
        dataType: "picklist",
        picklist: [
          { displayValue: "Güney", storedValue: "Güney" },
          { displayValue: "Kuzey", storedValue: "Kuzey" },
        ],
      });
      await add();
      await userEvent.selectOptions(screen.getByLabelText("Veri türü"), "Ondalık");
      await userEvent.type(screen.getByLabelText("Alan etiketi"), "Metraj");
      await userEvent.type(screen.getByLabelText("Varsayılan değer"), "12,5");
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(sent(1)).toMatchObject({ dataType: "double", decimalPlaces: 2, defaultValue: 12.5 });
    });

    it("previews an auto number, numbers records again and sorts radio options", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      const sent = (index: number) => {
        const call = fetchMock.mock.calls[index] as unknown as [string, RequestInit];
        return JSON.parse(String(call[1].body)).command;
      };
      const number = {
        ...{ ...field, id: "f2", apiName: "No", label: "No", dataType: "autonumber" as const },
        ...{ maxLength: undefined, readOnly: true, massUpdate: false },
        autoNumber: { prefix: "A-", start: 5, suffix: "" },
      };
      const rows = [
        ...editRows,
        { id: "f2", apiName: "No", label: "No", dataType: "Auto Number", custom: true },
      ];
      const data = { ...editor, fields: [field, number] };
      render(
        <LanguageProvider language="tr">
          <FieldsScreen orgSlug="o" module="Leads" rows={rows} editor={data} />
        </LanguageProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: "No alanını düzenle" }));
      expect(screen.getByRole("status").textContent).toBe("A-5");
      await userEvent.type(screen.getByLabelText("Son ek"), "/{{YYYY}");
      expect(screen.getByRole("status").textContent).toMatch(/^A-5\/20\d\d$/);
      await userEvent.click(screen.getByLabelText(/yeniden numarala/));
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(sent(0)).toEqual({
        type: "field.patch",
        fieldId: "f2",
        properties: { autoNumber: { prefix: "A-", start: 5, suffix: "/{YYYY}" } },
        renumber: true,
      });
      await userEvent.click(screen.getByRole("button", { name: /Alan.*Düzenle/ }));
      await userEvent.selectOptions(screen.getByLabelText("Veri türü"), "Radyo Düğmesi");
      await userEvent.type(screen.getByLabelText("Alan etiketi"), "Bölge");
      await userEvent.type(screen.getByLabelText("Seçenek 1"), "Şile");
      await userEvent.type(screen.getByLabelText("Seçenek 2"), "Çatalca");
      await userEvent.click(screen.getByRole("button", { name: "Alfabetik sırala" }));
      await userEvent.selectOptions(screen.getByLabelText("Biçim"), "Grup düğmeleri");
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(sent(1).field).toMatchObject({
        dataType: "picklist",
        radio: { style: "group", show: "all" },
        picklist: [{ displayValue: "Çatalca" }, { displayValue: "Şile" }],
      });
    });

    it("writes a formula from the lists, checks it and says what is wrong in Turkish", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      render(
        <LanguageProvider language="tr">
          <FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />
        </LanguageProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: /Alan.*Düzenle/ }));
      await userEvent.selectOptions(screen.getByLabelText("Veri türü"), "Formül");
      await userEvent.type(screen.getByLabelText("Alan etiketi"), "Uzunluk");
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(screen.getByRole("alert").textContent).toBe("Formül ifadesi boş olamaz.");
      expect(fetchMock).not.toHaveBeenCalled();
      await userEvent.selectOptions(screen.getByLabelText("İşlev ekle"), "Len(text)");
      await userEvent.selectOptions(screen.getByLabelText("Alan ekle"), "Custom A");
      const check = () =>
        userEvent.click(screen.getByRole("button", { name: "Sözdizimini denetle" }));
      await check();
      expect(screen.getByRole("status").textContent).toBe("Formül yarım kalmış.");
      const expression = screen.getByLabelText<HTMLTextAreaElement>("Formül", {
        selector: "textarea",
      });
      await userEvent.type(expression, ") * 2");
      expect(screen.queryByRole("status")).toBeNull();
      await check();
      expect(screen.getByRole("status").textContent).toBe("Formül doğru.");
      await userEvent.click(screen.getByLabelText("0 veya boş metin sayılır"));
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(JSON.parse(String(init.body)).command.field).toMatchObject({
        ...{ apiName: "Uzunluk", dataType: "double", decimalPlaces: 2, readOnly: true },
        formula: { expression: `Len(\${Custom_A}) * 2`, blank: "zero" },
      });
    });

    it("adds a rollup summary of a related module in Turkish and offers it only there", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      const of = (id: string, more: object) => ({ ...field, id, apiName: id, label: id, ...more });
      const related = [
        {
          module: "Deals",
          links: ["Account_Name"],
          fields: [
            of("Account_Name", { dataType: "lookup", lookup: { module: "Accounts" } }),
            of("Tutar", { dataType: "currency" }),
            of("Bitis", { dataType: "date" }),
          ],
        },
      ];
      const screenOf = (more: object) => (
        <LanguageProvider language="tr">
          <FieldsScreen
            {...{ orgSlug: "o", module: "Accounts", rows: editRows }}
            editor={{ ...editor, ...more }}
          />
        </LanguageProvider>
      );
      const view = render(screenOf({}));
      await userEvent.click(screen.getByRole("button", { name: /Alan.*Düzenle/ }));
      expect(screen.queryByRole("option", { name: "Özet Alan" })).toBeNull();
      view.unmount();
      render(screenOf({ related }));
      await userEvent.click(screen.getByRole("button", { name: /Alan.*Düzenle/ }));
      await userEvent.selectOptions(screen.getByLabelText("Veri türü"), "Özet Alan");
      await userEvent.type(screen.getByLabelText("Alan etiketi"), "Ciro");
      const save = () => userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      await save();
      expect(screen.getByRole("alert").textContent).toBe("İlişkili bir modül seçin.");
      await userEvent.selectOptions(screen.getByLabelText("İlişkili modül"), "Deals.Account_Name");
      expect(screen.queryByLabelText("Ondalık basamak")).toBeNull();
      await userEvent.selectOptions(screen.getByLabelText("İşlev"), "Toplam");
      expect(screen.getByRole("alert").textContent).toBe("Özetlenecek alanı seçin.");
      const options = [...screen.getByLabelText<HTMLSelectElement>("Özetlenecek alan").options];
      expect(options.map((option) => option.value)).toEqual(["", "Tutar"]);
      await userEvent.selectOptions(screen.getByLabelText("Özetlenecek alan"), "Tutar");
      await save();
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(JSON.parse(String(init.body)).command.field).toMatchObject({
        ...{ apiName: "Ciro", dataType: "currency", decimalPlaces: 2, readOnly: true },
        rollup: { module: "Deals", field: "Account_Name", function: "sum", aggregate: "Tutar" },
      });
    });

    it("lays out a subform in Turkish, standard or with fixed rows", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      const sent = () => {
        const [, init] = fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit];
        return JSON.parse(String(init.body)).command.field;
      };
      const open = async () => {
        await user.click(screen.getByRole("button", { name: /Alan.*Düzenle/ }));
        await user.selectOptions(screen.getByLabelText("Veri türü"), "Alt Form");
      };
      const save = () => user.click(screen.getByRole("button", { name: "Kaydet" }));
      const inside = (name: string) => within(screen.getByRole("group", { name }));
      render(
        <LanguageProvider language="tr">
          <FieldsScreen
            {...{ orgSlug: "o", module: "Accounts", rows: editRows }}
            editor={{ ...editor, layout: { ...editor.layout } }}
          />
        </LanguageProvider>,
      );
      await open();
      await user.type(screen.getAllByLabelText("Alan etiketi")[0] as HTMLElement, "İşler");
      await save();
      expect(screen.getByRole("alert").textContent).toBe("1: Alan etiketi girin.");
      await user.type(inside("Alan 1").getByLabelText("Alan etiketi"), "Görev");
      await user.click(inside("Görev").getByLabelText("Zorunlu"));
      await user.click(screen.getByRole("button", { name: "Alan ekle" }));
      await user.type(inside("Alan 2").getByLabelText("Alan etiketi"), "Müşteri");
      await user.selectOptions(
        inside("Müşteri").getByLabelText("Veri türü"),
        "Arama (Kayıt Bağlantısı)",
      );
      await user.selectOptions(screen.getByLabelText("Birden çok satırı şununla ekle"), "Müşteri");
      await save();
      expect(sent()).toMatchObject({
        ...{ apiName: "Isler", dataType: "subform" },
        subform: {
          ...{ type: "standard", maxRows: 25, bulkAdd: "Musteri" },
          columns: [{ apiName: "Gorev", required: true }, { apiName: "Musteri" }],
        },
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await open();
      await user.type(screen.getAllByLabelText("Alan etiketi")[0] as HTMLElement, "Plan");
      await user.click(screen.getByLabelText("Her kayıtta doldurulacak aynı satırlar bulunur"));
      await user.type(inside("Alan 1").getByLabelText("Alan etiketi"), "Dönem");
      await user.type(screen.getByLabelText("Seçenek 1"), "Bir");
      await user.type(screen.getByLabelText("Seçenek 2"), "İki");
      await user.selectOptions(screen.getByLabelText("Dönem, 1. satır"), "İki");
      await user.click(screen.getByRole("button", { name: /^Alan 2.*Satır/ }));
      await user.type(inside("Alan 2").getByLabelText("Alan etiketi"), "Hedef");
      await save();
      expect(sent().subform).toMatchObject({
        ...{ type: "fixed", maxRows: 1 },
        columns: [{ apiName: "Donem", given: true }, { apiName: "Hedef" }],
        rows: [{ values: { Donem: "İki" } }],
      });
    }, 20_000);

    it("names what uses a field instead of offering to delete it", async () => {
      const fetchMock = vi.fn(async () =>
        Response.json({
          uses: [
            { kind: "report", name: "Bölge raporu" },
            { kind: "report", name: "Aylık" },
            { kind: "threshold", name: "", module: "Leads" },
          ],
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      render(
        <LanguageProvider language="tr">
          <FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />
        </LanguageProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Custom A alanını sil" }));
      const dialog = await screen.findByRole("dialog", { name: "Custom A silinemez" });
      expect([...dialog.querySelectorAll("dt, dd")].map((row) => row.textContent)).toEqual([
        "Raporlar",
        "Bölge raporu",
        "Aylık",
        "Atama eşikleri",
        "Müşteri Adayları",
      ]);
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(fetchMock.mock.calls).toEqual([
        ["/crm/v2.2/settings/fields/uses?module=Leads&id=f1", expect.anything()],
      ]);
      await userEvent.click(within(dialog).getByRole("button", { name: "Kapat" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("warns what a deletion does, keeps the dialog on a refusal and restores", async () => {
      const refused = {
        code: "INVALID_DATA",
        message: "Used by these views: North.",
      };
      const fetchMock = vi
        .fn(async () => Response.json({ revision: "r2" }))
        .mockResolvedValueOnce(Response.json({ uses: [] }))
        .mockResolvedValueOnce(Response.json(refused, { status: 400 }));
      vi.stubGlobal("fetch", fetchMock);
      const data = { ...editor, retired: [{ ...field, id: "f2", label: "Old" }] };
      render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={data} />);
      await userEvent.click(screen.getByRole("button", { name: "Delete Custom A" }));
      const dialog = screen.getByRole("alertdialog");
      await waitFor(() =>
        expect(dialog.textContent).toContain("values already in the records are kept"),
      );
      // Only the question what uses the field was sent.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await userEvent.click(screen.getByRole("button", { name: "Delete Field" }));
      expect((await screen.findByRole("alert")).textContent).toContain("Used by these views");
      await userEvent.click(screen.getByRole("button", { name: "Delete Field" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      await userEvent.click(screen.getByRole("button", { name: "Restore Old" }));
      const [, init] = fetchMock.mock.calls[3] as unknown as [string, RequestInit];
      expect(JSON.parse(String(init.body)).command).toMatchObject({
        type: "field.restore",
        fieldId: "f2",
        layout: { sections: [{ fields: ["f1", "f2"] }] },
      });
    });

    describe("global sets", () => {
      const option = (name: string) => ({ displayValue: name, storedValue: name });
      const choice = {
        ...{ ...field, dataType: "picklist" as const, maxLength: undefined },
        picklist: [option("-None-"), option("Kuzey"), option("Güney")],
      };
      const region = { id: "Region", name: "Bölge", options: [option("Kuzey"), option("Ege")] };
      const open = async (of: Partial<typeof choice> & { globalSet?: string } = {}) => {
        const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
        vi.stubGlobal("fetch", fetchMock);
        const data = { ...editor, fields: [{ ...choice, ...of }], sets: [region] };
        render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={data as never} />);
        await userEvent.click(screen.getByRole("button", { name: "Edit Custom A" }));
        return () => {
          const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
          return JSON.parse(String(init.body)).command;
        };
      };

      it("give a field their values once its own ones have a place to go", async () => {
        sets.loadJoinImpact.mockResolvedValue({
          data: [{ value: "Güney", label: "Güney", records: 2, uses: [] }],
        });
        const command = await open();
        await userEvent.selectOptions(screen.getByLabelText("Values from"), "Bölge");
        expect(screen.queryByRole("textbox", { name: "Option 1" })).toBeNull();
        const replaced = await screen.findByRole("combobox", { name: /In place of Güney/ });
        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        expect(screen.getByRole("alert").textContent).toBe("Choose a value for each of them.");
        await userEvent.selectOptions(replaced, "Ege");
        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(command()).toMatchObject({
          properties: { globalSet: "Region" },
          replaceValues: { Güney: "Ege" },
        });
        expect(command().properties).not.toHaveProperty("picklist");
      });

      it("let a field go with the values it has", async () => {
        const command = await open({ globalSet: "Region" });
        expect(screen.getByText(/changed there: Kuzey, Güney/)).toBeDefined();
        await userEvent.selectOptions(screen.getByLabelText("Values from"), "Values of this field");
        expect(screen.getByRole("textbox", { name: "Option 2" })).toHaveProperty("value", "Kuzey");
        await userEvent.click(screen.getByRole("button", { name: "Save" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(command().properties).toEqual({ globalSet: null });
      });

      it("are made from the values of a field", async () => {
        sets.createSetFromField.mockResolvedValue({ status: "success" });
        await open();
        await userEvent.click(screen.getByRole("button", { name: "Save as global set" }));
        const name = screen.getByLabelText("Name of the global set");
        await userEvent.clear(name);
        await userEvent.type(name, "Yön");
        await userEvent.click(screen.getByRole("button", { name: "Save as global set" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(sets.createSetFromField).toHaveBeenCalledWith("o", "Leads", "f1", "r1", "Yön");
      });
    });
  });
});
