import type { FieldDefinition, OfferedFlow } from "@crm/core/records";
import type { GuidedFlow, GuidedProduct } from "@crm/core/records/cpq";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AddGuided } from "@/components/records/line-items/add-guided";
import { LanguageProvider } from "@/i18n/client-provider";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { GuidedForm } from "./guided-form";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: { saveCpqRule: vi.fn(), previewGuidedFlow: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);
afterEach(cleanup);

const field = (values: object) =>
  ({ required: false, readOnly: false, unique: false, ...values }) as unknown as FieldDefinition;
const fields = {
  Products: [
    field({
      apiName: "Product_Category",
      label: "Product Category",
      dataType: "picklist",
      picklist: ["-None-", "Hardware", "Software"].map((value) => ({
        displayValue: value,
        storedValue: value,
      })),
    }),
    field({ apiName: "Unit_Price", label: "Unit Price", dataType: "currency" }),
    field({ apiName: "Product_Active", label: "Product Active", dataType: "boolean" }),
  ],
  Vendors: [field({ apiName: "Vendor_Name", label: "Vendor Name", dataType: "text" })],
};
const questions: GuidedFlow["questions"] = [
  {
    title: "Fiyat",
    text: "Bütçe nedir?",
    inputs: [
      { module: "Products", field: "Product_Category" },
      { module: "Products", field: "Unit_Price" },
    ],
  },
];
const stamp = "2026-12-01T09:00:00.000Z";
const input = {
  name: "Boru seç",
  description: "",
  active: true,
  module: "Quotes",
  layoutId: "Quotes:layout:default",
  questions,
} as const;
const rule: GuidedFlow = {
  ...input,
  kind: "guided",
  id: "flow",
  revision: 3,
  position: 1,
  createdBy: "ada",
  createdAt: stamp,
  updatedBy: "ada",
  updatedAt: stamp,
};
const pipe: GuidedProduct = {
  id: "pipe",
  name: "Boru",
  code: "B-1",
  unitPrice: 1234.5,
  description: null,
  taxes: ["Vat"],
};
const show = (children: React.ReactNode, service = {}) =>
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={{ ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: "." }}>
        <ApiProvider orgSlug="acme" service={service as ClientRecordService}>
          {children}
        </ApiProvider>
      </FormatProvider>
    </LanguageProvider>,
  );
beforeEach(() => {
  vi.clearAllMocks();
  actions.saveCpqRule.mockResolvedValue({ status: "success", id: "flow" });
  actions.previewGuidedFlow.mockResolvedValue({ products: [pipe], total: 1 });
});

it("designs questions, and saves only once each of them is complete", async () => {
  const user = userEvent.setup();
  show(<GuidedForm orgSlug="acme" rule={rule} fields={fields} readOnly={false} />);
  const save = screen.getByRole("button", { name: "Kaydet" }) as HTMLButtonElement;
  await user.click(screen.getByRole("button", { name: /Yeni Soru Ekle/ }));
  expect(save.disabled).toBe(true);
  await user.type(screen.getByRole("textbox", { name: "Soru Başlığı" }), "Üretici");
  await user.type(screen.getByRole("textbox", { name: "Soru" }), "Kim üretsin?");
  await user.selectOptions(screen.getByRole("combobox", { name: "1. girdinin modülü" }), "Vendors");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "1. girdinin alanı" }),
    "Vendor_Name",
  );
  await user.click(save);
  expect(actions.saveCpqRule).toHaveBeenCalledWith(
    "acme",
    "guided",
    {
      ...input,
      questions: [
        ...questions,
        {
          title: "Üretici",
          text: "Kim üretsin?",
          inputs: [{ module: "Vendors", field: "Vendor_Name" }],
        },
      ],
    },
    { id: "flow", revision: 3 },
  );
});

it("does not offer to ask whether a product is sold", async () => {
  show(<GuidedForm orgSlug="acme" rule={rule} fields={fields} readOnly={false} />);
  const choice = screen.getByRole("combobox", { name: "2. girdinin alanı" });
  const offered = [...choice.querySelectorAll("option")].map((one) => one.value);
  // Neither what the question asks already nor whether it is active.
  expect(offered).toEqual(["", "Unit_Price"]);
});

it("previews the flow without adding anything", async () => {
  const user = userEvent.setup();
  show(<GuidedForm orgSlug="acme" rule={rule} fields={fields} readOnly={false} />);
  await user.click(screen.getByRole("button", { name: "Önizleme" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Ürünleri Göster" }));
  expect(await dialog.findByText("1.234,50")).toBeTruthy();
  expect(dialog.queryByRole("checkbox")).toBeNull();
  expect(dialog.queryByRole("button", { name: /^Ekle/ })).toBeNull();
});

const flow: OfferedFlow = { id: "flow", name: "Boru seç", description: "", questions };
const formService = (guidedProducts: unknown) => ({
  guidedFlows: async () => [flow],
  guidedProducts,
  getModule: async (module: "Products" | "Vendors") => ({
    apiName: module,
    fields: fields[module],
  }),
});

it("narrows the products with Turkish numbers and adds the chosen ones", async () => {
  const user = userEvent.setup();
  const guidedProducts = vi.fn(async () => ({ products: [pipe], total: 1 }));
  const onAdd = vi.fn();
  show(
    <AddGuided module="Quotes" room={5} disabled={false} onAdd={onAdd} />,
    formService(guidedProducts),
  );
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Yönlendirmeli Satış ile Ekle" }),
    "Boru seç",
  );
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("checkbox", { name: "Hardware" }));
  expect(dialog.queryByRole("checkbox", { name: "-None-" })).toBeNull();
  await user.type(dialog.getByRole("textbox", { name: /en çok/ }), "1.500,25");
  await waitFor(() =>
    expect(guidedProducts).toHaveBeenLastCalledWith("Quotes", "flow", [
      { question: 0, input: 0, options: ["Hardware"] },
      { question: 0, input: 1, to: 1500.25 },
    ]),
  );
  await user.click(dialog.getByRole("button", { name: "Ürünleri Göster" }));
  await user.click(await dialog.findByRole("checkbox", { name: "Boru" }));
  await user.click(dialog.getByRole("button", { name: "Ekle (1)" }));
  expect(onAdd).toHaveBeenCalledWith([pipe]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("says that products could not be loaded, and lets nobody add more than fits", async () => {
  const user = userEvent.setup();
  const guidedProducts = vi.fn(async () => ({
    products: [pipe, { ...pipe, id: "b", name: "Bant" }],
    total: 250,
  }));
  show(
    <AddGuided module="Quotes" room={1} disabled={false} onAdd={() => undefined} />,
    formService(guidedProducts),
  );
  await user.selectOptions(await screen.findByRole("combobox"), "Boru seç");
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Ürünleri Göster" }));
  await user.click(await dialog.findByRole("checkbox", { name: "Boru" }));
  await user.click(dialog.getByRole("checkbox", { name: "Bant" }));
  expect((dialog.getByRole("button", { name: "Ekle (2)" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(dialog.getByText(/250 üründen 2 tanesi/)).toBeTruthy();
  guidedProducts.mockRejectedValue(new Error("offline"));
  await user.click(dialog.getByRole("button", { name: "Yanıtları Düzenle" }));
  await user.click(dialog.getByRole("checkbox", { name: "Software" }));
  expect(await dialog.findByText(/Ürünler yüklenemedi/)).toBeTruthy();
});
