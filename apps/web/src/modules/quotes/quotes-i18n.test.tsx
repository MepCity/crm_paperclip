import { afterEach, expect, test } from "vitest";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { documentLanguageText } from "../document-language-text";

afterEach(() => {
  document.documentElement.lang = "";
});

test("Turkish interface names the commerce modules and their fields in Turkish", () => {
  const t = translator("tr") as (key: MessageKey) => string;
  const adapter = createMetadataDisplayAdapter(t, "tr");
  const quote = adapter.getModuleSingular("Quotes", "Quote");
  expect(quote).toBe("Teklif");
  expect(translator("tr")("records.actions.create", { module: quote })).toBe("Teklif Oluştur");
  expect(adapter.getModulePlural("Invoices", "Invoices")).toBe("Faturalar");
  expect(adapter.getFieldLabel("Quotes", { apiName: "Quote_Stage", label: "Quote Stage" })).toBe(
    "Teklif Aşaması",
  );
  expect(adapter.getFieldLabel("Quotes", { apiName: "Valid_Till", label: "Valid Until" })).toBe(
    "Son Geçerlilik Tarihi",
  );
});

test("convert confirm copy follows the document language", () => {
  expect(documentLanguageText("commerce.quotes.convertTitle")).toBe("Convert Quote");
  document.documentElement.lang = "tr";
  expect(documentLanguageText("commerce.quotes.convertTitle")).toBe("Teklifi Dönüştür");
});
