import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { LanguageProvider } from "./client-provider";
import { moduleSuffixLabel, useRecordLabel } from "./record-labels";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const turkish = ({ children }: { children: ReactNode }) => (
  <LanguageProvider language="tr">{children}</LanguageProvider>
);

test("translates organize-details, namespace labels and module names in Turkish", () => {
  const { result } = renderHook(() => useRecordLabel(), { wrapper: turkish });
  const label = result.current;
  expect(label("Organize Quote Details")).toBe("Teklif Detaylarını Düzenle");
  expect(label("Organize Quotes Details")).toBe("Teklif Detaylarını Düzenle");
  expect(label("Compose Email")).toBe("E-posta Oluştur");
  expect(label("Mails")).toBe("Postalar");
  expect(moduleSuffixLabel(" - Contacts", label)).toBe(" - Kişiler");
  expect(moduleSuffixLabel("%", label)).toBe("%");
  expect(label("Customize")).not.toBe("Customize");
  expect(label("Export Quotes")).not.toBe("Export Quotes");
  expect(label("Invoice")).toBe("Fatura");
  expect(label("Add")).toBe("Ekle");
  expect(label("Some custom text")).toBe("Some custom text");
});

test("keeps English labels unchanged", () => {
  const { result } = renderHook(() => useRecordLabel());
  expect(result.current("Organize Quote Details")).toBe("Organize Quote Details");
  expect(result.current("Customize")).toBe("Customize");
});
