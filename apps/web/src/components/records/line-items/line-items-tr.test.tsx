import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { LineItemTable } from "./line-item-table";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders line item columns and totals in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <LineItemTable title="Kalemler" items={[]} totals={{}} />
    </LanguageProvider>,
  );
  expect(screen.getByRole("columnheader", { name: "Ürün Adı" })).toBeTruthy();
  expect(screen.getByText("Genel Toplam (TL)")).toBeTruthy();
});
