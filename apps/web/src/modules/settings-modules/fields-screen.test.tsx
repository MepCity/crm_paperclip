// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FieldsScreen } from "./fields-screen";

const refresh = vi.fn();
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

    it("offers every type it can add and sends a revisioned create command", async () => {
      const fetchMock = vi.fn(async () => Response.json({ revision: "r2" }));
      vi.stubGlobal("fetch", fetchMock);
      render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />);
      await userEvent.click(screen.getByRole("button", { name: "Create and Edit Fields" }));
      const options = screen.getAllByRole("option").map((o) => o.textContent);
      for (const type of ["Single Line", "Percent", "Pick List", "Lookup", "User", "Auto Number"])
        expect(options).toContain(type);
      expect(screen.getByRole("option", { name: /Formula/ })).toHaveProperty("disabled", true);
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
            { code: "INVALID_DATA", details: { refusals: [{ code: "required_unplaced" }] } },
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
      const refusals = [
        { code: "option_in_use", values: { option: "Kuzey" } },
        { code: "new_one" },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({ code: "INVALID_DATA", details: { refusals } }, { status: 400 }),
        ),
      );
      render(
        <LanguageProvider language="tr">
          <FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={editor} />
        </LanguageProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Custom A alanını düzenle" }));
      await userEvent.type(screen.getByLabelText("Alan etiketi"), " X");
      await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
      expect(screen.getByRole("alert").textContent).toBe(
        'Kayıtlar hâlâ "Kuzey" seçeneğini kullanıyor.',
      );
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

    it("warns what a deletion does, keeps the dialog on a refusal and restores", async () => {
      const refused = {
        code: "INVALID_DATA",
        message: "Check the highlighted fields.",
        details: { refusals: [{ code: "used_by_views", values: { views: "North" } }] },
      };
      const fetchMock = vi
        .fn(async () => Response.json({ revision: "r2" }))
        .mockResolvedValueOnce(Response.json(refused, { status: 400 }));
      vi.stubGlobal("fetch", fetchMock);
      const data = { ...editor, retired: [{ ...field, id: "f2", label: "Old" }] };
      render(<FieldsScreen orgSlug="o" module="Leads" rows={editRows} editor={data} />);
      await userEvent.click(screen.getByRole("button", { name: "Delete Custom A" }));
      const dialog = screen.getByRole("alertdialog");
      expect(dialog.textContent).toContain("values already in the records are kept");
      expect(fetchMock).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Delete Field" }));
      expect((await screen.findByRole("alert")).textContent).toContain("Used by these views");
      await userEvent.click(screen.getByRole("button", { name: "Delete Field" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      await userEvent.click(screen.getByRole("button", { name: "Restore Old" }));
      const [, init] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
      expect(JSON.parse(String(init.body)).command).toMatchObject({
        type: "field.restore",
        fieldId: "f2",
        layout: { sections: [{ fields: ["f1", "f2"] }] },
      });
    });
  });
});
