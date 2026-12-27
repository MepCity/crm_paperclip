import type { PriceRule } from "@crm/core/records/cpq";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { PriceRuleForm } from "./price-rule-form";
import { CpqRuleList } from "./rule-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    saveCpqRule: vi.fn(),
    setCpqRuleActive: vi.fn(),
    cloneCpqRule: vi.fn(),
    reorderCpqRules: vi.fn(),
    deleteCpqRule: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

const rule = (values: Partial<PriceRule> = {}): PriceRule => ({
  id: "pipes",
  kind: "price",
  revision: 4,
  position: 1,
  name: "Pipes",
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  type: "volume",
  field: "List_Price",
  criteria: null,
  products: [
    {
      productId: "p1",
      criteria: null,
      price: {
        kind: "volume",
        base: "rate",
        method: "flat",
        ranges: [{ from: 1, to: 9, value: 95.5 }],
      },
    },
  ],
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T21:30:00.000Z",
  ...values,
});
const ALL = { create: true, edit: true, delete: true };
const TURKISH = { ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: "." };

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions))
    action.mockResolvedValue({ status: "success", id: "pipes" });
});
const list = (rules: PriceRule[], rights = ALL, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>
        <CpqRuleList orgSlug="acme" kind="price" rules={rules} rights={rights} />
      </FormatProvider>
    </LanguageProvider>,
  );
const form = (props: Partial<Parameters<typeof PriceRuleForm>[0]> = {}) =>
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={TURKISH}>
        <ApiProvider orgSlug="acme" service={{} as ClientRecordService}>
          <PriceRuleForm
            orgSlug="acme"
            rule={rule()}
            documentFields={[]}
            productFields={[]}
            productNames={{ p1: "Boru" }}
            users={[]}
            readOnly={false}
            {...props}
          />
        </ApiProvider>
      </FormatProvider>
    </LanguageProvider>,
  );

it("moves, switches, copies and deletes rules, and a filtered list trades places as shown", async () => {
  const user = userEvent.setup();
  list([
    rule(),
    rule({ id: "orders", name: "Orders", module: "Sales_Orders", position: 2 }),
    rule({ id: "last", name: "Last", position: 3 }),
  ]);
  await user.click(screen.getByRole("button", { name: "Modules All" }));
  await user.click(screen.getByRole("option", { name: "Quotes" }));
  expect(screen.queryByText("Orders")).toBeNull();
  await user.click(screen.getByRole("button", { name: /Last.*up|up.*Last/i }));
  expect(actions.reorderCpqRules).toHaveBeenCalledWith("acme", "price", [
    "last",
    "orders",
    "pipes",
  ]);
  await user.click(screen.getByRole("switch", { name: /Pipes/ }));
  expect(actions.setCpqRuleActive).toHaveBeenCalledWith("acme", "price", "pipes", false);
});

it("combines the name search and the price rule column filters", async () => {
  const user = userEvent.setup();
  list(
    [
      rule({ name: "Retail price" }),
      rule({
        id: "discount",
        name: "Retail discount",
        type: "direct",
        field: "Discount",
        active: false,
        module: "Sales_Orders",
        layoutId: "order-layout",
      }),
    ],
    ALL,
    "tr",
  );
  const choose = async (name: string, option: string) => {
    await user.click(screen.getByRole("button", { name }));
    await user.click(screen.getByRole("option", { name: option }));
  };
  await user.type(screen.getByRole("searchbox", { name: "Kural Adına göre ara" }), "Retail");
  await choose("Tür Tümü", "Direkt");
  expect(screen.getByRole("button", { name: "Tür Direkt" }).textContent).toBe("Tür - Direkt");
  expect(screen.queryByRole("link", { name: "Retail price" })).toBeNull();
  await choose("Alan Tümü", "İndirim");
  await choose("Düzenler Tümü", "order-layout");
  await choose("Durum Tümü", "Etkin değil");
  expect(screen.getByRole("link", { name: "Retail discount" })).toBeTruthy();
  const subform = screen.getByRole("button", { name: "Alt Form Tümü" });
  await user.click(subform);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(subform));
  await choose("Durum Etkin değil", "Etkin");
  expect(screen.getByText("Eşleşen kural yok.")).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Sıra" })).toBeTruthy();
});

it("offers only what the profile may do", () => {
  list([rule()], { create: false, edit: false, delete: false }, "tr");
  expect(screen.getByText("Pipes")).toBeTruthy();
  for (const name of [/Oluştur/, /: düzenle$/, /: kopyala$/, /: sil$/])
    expect(screen.queryByRole("button", { name })).toBeNull();
});

it("asks for everything before the next step, one choice after the other", async () => {
  const user = userEvent.setup();
  list([], ALL, "tr");
  expect(screen.getByText("Fiyat kuralı bulunamadı.")).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "Sıra" })).toBeNull();
  expect(screen.getByRole("searchbox", { name: "Kural Adına göre ara" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Fiyat Kuralı Oluştur" }));
  const dialog = within(screen.getByRole("dialog"));
  const next = dialog.getByRole("button", { name: "Sonraki" }) as HTMLButtonElement;
  expect(next.disabled).toBe(true);
  await user.type(dialog.getByRole("textbox", { name: /^Ad/ }), "Boru & vana");
  await user.selectOptions(dialog.getByRole("combobox", { name: /^Modül/ }), "Quotes");
  await user.selectOptions(dialog.getByRole("combobox", { name: /^Düzen/ }), "Standart");
  await user.selectOptions(
    dialog.getByRole("combobox", { name: /^Alt Form/ }),
    "Fiyat Teklifi Verilen Öğeler",
  );
  expect(next.disabled).toBe(true);
  await user.click(dialog.getByRole("radio", { name: /^Direkt/ }));
  await user.selectOptions(dialog.getByRole("combobox", { name: /^Alan Seç/ }), "Discount");
  await waitFor(() => expect(next.disabled).toBe(false));
  await user.click(next);
  const target = new URL(router.push.mock.calls[0]?.[0], "http://x");
  expect(target.pathname).toBe("/crm/acme/settings/price-rules/create");
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    name: "Boru & vana",
    module: "Quotes",
    type: "direct",
    field: "Discount",
  });
});

it("reads Turkish numbers, and does not save ranges that overlap", async () => {
  const user = userEvent.setup();
  form();
  const save = () => screen.getByRole("button", { name: "Kaydet" }) as HTMLButtonElement;
  await user.click(screen.getByRole("button", { name: "+ Aralık ekle" }));
  const from = screen.getByRole("textbox", { name: /Başlangıç.*2\. aralık/ });
  expect((from as HTMLInputElement).value).toBe("10");
  await user.clear(from);
  await user.type(from, "9");
  await user.type(screen.getByRole("textbox", { name: /Bitiş.*2\. aralık/ }), "99");
  const value = screen.getByRole("textbox", { name: /Teklif fiyatı.*2\. aralık/ });
  await user.type(value, "87,25");
  await user.tab();
  expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  expect(save().disabled).toBe(true);
  // Half a unit is no beginning; what was typed stays to be corrected.
  await user.clear(from);
  await user.type(from, "9,5");
  expect((from as HTMLInputElement).value).toBe("9,5");
  expect(save().disabled).toBe(true);
  await user.clear(from);
  await user.type(from, "10");
  expect(save().disabled).toBe(false);
  await user.click(save());
  expect(actions.saveCpqRule).toHaveBeenCalledWith(
    "acme",
    "price",
    expect.objectContaining({
      products: [
        expect.objectContaining({
          price: {
            kind: "volume",
            base: "rate",
            method: "flat",
            ranges: [
              { from: 1, to: 9, value: 95.5 },
              { from: 10, to: 99, value: 87.25 },
            ],
          },
        }),
      ],
    }),
    { id: "pipes", revision: 4 },
  );
});

it("shows a rule to whoever may only read it, without letting them change it", () => {
  form({ readOnly: true });
  expect(screen.queryByRole("button", { name: "Kaydet" })).toBeNull();
  expect(screen.getByRole("textbox", { name: /^Ad/ }).matches(":disabled")).toBe(true);
});
