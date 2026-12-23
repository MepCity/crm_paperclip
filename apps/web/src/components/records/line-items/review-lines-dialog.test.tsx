import type { LineSuggestion } from "@crm/core/records/cpq";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { suggestedLines } from "./line-item-model";
import { ReviewLinesDialog } from "./review-lines-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
afterEach(cleanup);
const valve: LineSuggestion = {
  rule: { id: "kit", name: "Set" },
  base: "Boru",
  product: { id: "valve", name: "Vana" },
  quantity: 2,
  description: "Pirinç",
  unitPrice: 250.5,
  taxes: [{ name: "Vat" }],
  free: false,
};

it("shows each change and hands back only the chosen products", async () => {
  const user = userEvent.setup();
  const onContinue = vi.fn();
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={{ ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: "." }}>
        <ReviewLinesDialog
          changes={[
            { kind: "added", rule: "Set", product: "Conta", quantity: 2.5 },
            { kind: "updated", rule: "Set", product: "Boru", quantity: 5, quantityBefore: 4 },
          ]}
          suggestions={[valve, { ...valve, product: { id: "tape", name: "Bant" } }]}
          onCancel={() => undefined}
          onContinue={onContinue}
        />
      </FormatProvider>
    </LanguageProvider>,
  );
  expect(screen.getByText("2,5")).toBeTruthy();
  expect(screen.getByText("4 → 5")).toBeTruthy();
  await user.click(screen.getByRole("checkbox", { name: "Vana: ekle" }));
  await user.click(screen.getByRole("button", { name: "Ekle ve Devam Et" }));
  expect(onContinue).toHaveBeenCalledWith([valve]);
});

it("turns a chosen product into a line with its taxes and the rule it came from", () => {
  expect(suggestedLines([valve])).toEqual([
    {
      Product_Name: { module: "Products", id: "valve", name: "Vana" },
      Description: "Pirinç",
      Quantity: 2,
      List_Price: 250.5,
      Line_Tax: [{ name: "Vat" }],
      Product_Rule: { id: "kit", name: "Set", kind: "suggested", for: "" },
    },
  ]);
});
