import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { LineItemTable } from "./line-item-table";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test.each([
  ["TRY", "TL"],
  ["USD", "$"],
])("renders line item columns and totals in Turkish with home currency %s", (code, symbol) => {
  render(
    <LanguageProvider language="tr">
      <FormatProvider
        format={{ ...DEFAULT_FORMAT, homeCurrency: code, currencySymbols: { [code]: symbol } }}
      >
        <LineItemTable title="Kalemler" items={[]} totals={{}} />
      </FormatProvider>
    </LanguageProvider>,
  );
  expect(screen.getByRole("columnheader", { name: "Ürün Adı" })).toBeTruthy();
  expect(screen.getByText(`Genel Toplam (${symbol})`)).toBeTruthy();
});
