import type { MaskableModule } from "@crm/core/masking";
import { type MaskingSettings, NO_MASKING } from "@crm/core/masking/model";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, ModuleNamesProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { FieldMaskingScreen } from "./field-masking-screen";

const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ saveFieldMasking: save }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const field = (apiName: string, label: string, type: string) => ({ apiName, label, type });
const modules = [
  {
    module: "Leads",
    fields: [
      field("Phone", "Phone", "phone"),
      field("Annual_Revenue", "Annual Revenue", "currency"),
    ],
    copies: [{ from: "Phone", module: "Contacts", to: "Phone" }],
  },
  { module: "Contacts", fields: [field("Phone", "Phone", "phone")], copies: [] },
] as unknown as MaskableModule[];
const RULE = { type: "phone" as const, style: "full" as const, count: null, profiles: [] };
const profiles = [
  { id: "a", name: "Administrator" },
  { id: "s", name: "Sales" },
];

function show(initial: MaskingSettings = NO_MASKING, language: "en" | "tr" = "en") {
  render(
    <LanguageProvider language={language}>
      <FieldMaskingScreen orgSlug="o" initial={initial} modules={modules} profiles={profiles} />
    </LanguageProvider>,
  );
  return userEvent.setup();
}

describe("the settings of field masks", () => {
  it("masks the last characters of a field for everybody but the chosen profiles", async () => {
    save.mockImplementation(async (_org, input, revision) => ({
      ok: true,
      settings: { ...NO_MASKING, ...input, revision: revision + 1 },
    }));
    const user = show();
    expect(screen.queryByLabelText("Add a field")).toBeNull();
    await user.click(screen.getByRole("switch", { name: "Field Masking" }));
    expect(screen.getByText("No field of this module is masked.")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Add a field"), "Phone");
    const table = within(screen.getByRole("table"));
    expect(table.getByText(/Contacts: Phone/)).toBeTruthy();
    await user.selectOptions(table.getByLabelText("Mask of Phone"), "last");
    const count = table.getByLabelText("Number of masked characters of Phone");
    await user.clear(count);
    await user.type(count, "7");
    expect(table.getByText(/^\+90 555 .*\*{7}$/)).toBeTruthy();
    // A conversion would hand the value on, so its target gets the same mask.
    await user.click(table.getByRole("button", { name: "Mask the copies of Phone too" }));
    expect(table.queryByRole("button", { name: "Mask the copies of Phone too" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith(
      "o",
      expect.objectContaining({
        enabled: true,
        fields: {
          Leads: { Phone: { style: "last", count: 7, profiles: [] } },
          Contacts: { Phone: { style: "last", count: 7, profiles: [] } },
        },
      }),
      NO_MASKING.revision,
    );
    expect((await screen.findByRole("status")).textContent).toBe("Saved.");
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows a refusal by its field and warns of values that leave without a mask", async () => {
    save.mockResolvedValue({
      ok: false,
      message: "Check the fields.",
      fields: { "Leads.Annual_Revenue": [{ text: "A layout rule uses it." }] },
    });
    const user = show();
    await user.click(screen.getByRole("switch", { name: "Field Masking" }));
    await user.selectOptions(screen.getByLabelText("Add a field"), "Annual_Revenue");
    // A number has only one mask.
    expect(
      within(screen.getByLabelText("Mask of Annual Revenue")).getAllByRole("option"),
    ).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText("API"), "unmasked");
    expect(screen.getByText(/gets the real value/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Leads, Annual Revenue: A layout rule uses it.");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("switch", { name: "Field Masking" }));
    expect((screen.getByLabelText("API") as HTMLSelectElement).value).toBe("permission");
  });

  it.each([
    ["en", "Leads, Phone: Converting copies the value to Firms: Direct line."],
    [
      "tr",
      'Müşteri Adayları, Telefon: Dönüştürme bu değeri "Firms: Direct line" alanına kopyalıyor.',
    ],
  ] as const)("names a renamed module and field in a refusal (%s)", async (language, sentence) => {
    save.mockResolvedValue({
      ok: false,
      message: "Check the fields.",
      fields: {
        "Leads.Phone": [
          {
            text: "Accounts: Phone",
            key: "maskingCopy",
            values: { module: "Accounts", field: "Phone" },
          },
          {
            text: "raw",
            key: "maskingRule",
            values: { uses: "Annual Revenue", field: "Annual_Revenue", custom: 0 },
          },
        ],
      },
    });
    const copy = { from: "Phone", module: "Accounts", to: "Phone", label: "Direct line" };
    const [leads, contacts] = modules as [MaskableModule, MaskableModule];
    render(
      <LanguageProvider language={language}>
        <ModuleNamesProvider names={{ Accounts: { singular: "Firm", plural: "Firms" } }}>
          <FieldMaskingScreen
            orgSlug="o"
            initial={{ ...NO_MASKING, fields: { Leads: { Phone: RULE } } }}
            modules={[{ ...leads, copies: [{ ...copy, custom: false }] }, contacts]}
            profiles={profiles}
          />
        </ModuleNamesProvider>
      </LanguageProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("switch"));
    await user.click(screen.getByRole("button", { name: language === "en" ? "Save" : "Kaydet" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(sentence);
    expect(alert.textContent).toContain(language === "en" ? "Annual Revenue" : "Yıllık Gelir");
    expect(alert.textContent).not.toMatch(/Accounts|Annual_Revenue|raw/);
  });

  it("speaks Turkish", async () => {
    const user = show(NO_MASKING, "tr");
    const toggle = screen.getByRole("switch", { name: "Alan Maskeleme" });
    expect(screen.getByRole("heading", { name: "Alan Maskeleme" })).toBeTruthy();
    toggle.focus();
    await user.keyboard(" ");
    expect(screen.getByText("Bu modülde maskeli alan yok.")).toBeTruthy();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await user.click(screen.getByRole("button", { name: "İptal" }));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(/settings\.fieldMasking/)).toBeNull();
  });
});
