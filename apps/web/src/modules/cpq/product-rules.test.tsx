import type { ProductRule } from "@crm/core/records/cpq";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ProductRuleForm } from "./product-rule-form";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: { saveCpqRule: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  actions.saveCpqRule.mockResolvedValue({ status: "success", id: "kit" });
});

const stamp = "2026-12-01T09:00:00.000Z";
const input = {
  name: "Set",
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  on: "both",
  criteria: null,
  products: [{ productId: "pipe", criteria: null }],
  required: [
    {
      productId: "seal",
      quantity: { kind: "formula", rounding: "ceil", multiplier: 0.5 },
      description: null,
      free: false,
      duplicates: "skip",
    },
  ],
  suggested: [],
  excluded: [],
  update: null,
  limits: null,
} as const;
const rule = {
  ...input,
  kind: "product",
  id: "kit",
  revision: 2,
  position: 1,
  createdBy: "ada",
  createdAt: stamp,
  updatedBy: "ada",
  updatedAt: stamp,
} as unknown as ProductRule;
const form = (readOnly = false) =>
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={{ ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: "." }}>
        <ApiProvider orgSlug="acme" service={{} as ClientRecordService}>
          <ProductRuleForm
            orgSlug="acme"
            rule={rule}
            documentFields={[]}
            productFields={[]}
            productNames={{ pipe: "Boru", seal: "Conta" }}
            users={[]}
            readOnly={readOnly}
          />
        </ApiProvider>
      </FormatProvider>
    </LanguageProvider>,
  );
const save = () => screen.getByRole("button", { name: "Kaydet" }) as HTMLButtonElement;

it("sends what it was given back unchanged, apart from what somebody edits", async () => {
  const user = userEvent.setup();
  form();
  const number = screen.getByRole("textbox", { name: "Conta: sayı" }) as HTMLInputElement;
  expect(number.value).toBe("0,5");
  await user.clear(number);
  await user.type(number, "1,25");
  await user.click(screen.getByRole("checkbox", { name: "Conta: ücretsiz olarak ayarla" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta: kullanıcı zaten eklediyse" }),
    "Bir kez daha ekle",
  );
  await user.click(screen.getByRole("radio", { name: "Oluştur" }));
  await user.type(screen.getByRole("textbox", { name: "En çok" }), "1.000");
  await user.click(save());
  expect(actions.saveCpqRule).toHaveBeenCalledWith(
    "acme",
    "product",
    {
      ...input,
      on: "create",
      required: [
        {
          ...input.required[0],
          quantity: { kind: "formula", rounding: "ceil", multiplier: 1.25 },
          free: true,
          duplicates: null,
        },
      ],
      limits: { min: null, max: 1000 },
    },
    { id: "kit", revision: 2 },
  );
});

it("does not save a rule that does nothing, and offers no formula for any product", async () => {
  const user = userEvent.setup();
  form();
  await user.click(screen.getByRole("radio", { name: "Herhangi bir Ürün" }));
  const kind = screen.getByRole("combobox", { name: "Conta: miktar türü" });
  expect([...kind.querySelectorAll("option")].map((one) => one.textContent)).toEqual([
    "Sabit miktar",
  ]);
  expect(save().disabled).toBe(false);
  await user.click(screen.getByRole("button", { name: "Conta: çıkar" }));
  expect(save().disabled).toBe(true);
});

it("names the product a refusal is about", async () => {
  const user = userEvent.setup();
  actions.saveCpqRule.mockResolvedValue({
    status: "error",
    message: "",
    fieldErrors: { "required.0.quantity.multiplier": ["0’dan büyük bir sayı girin."] },
  });
  form();
  await user.click(save());
  expect((await screen.findByRole("alert")).textContent).toContain("Conta");
});

it("is closed for whoever may only read it", () => {
  form(true);
  expect(screen.queryByRole("button", { name: "Kaydet" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Conta: sayı" }).matches(":disabled")).toBe(true);
});
