import { type MessageFormatElement, parse, TYPE } from "@formatjs/icu-messageformat-parser";
import { describe, expect, it } from "vitest";
import { catalog, english, mergeCatalog, SAFE_ERROR, translator, turkish } from "./catalogs";
import { resolveLanguage } from "./resolve-language";

function leaves(tree: object, prefix = ""): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tree).flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return typeof value === "string" ? [[path, value]] : Object.entries(leaves(value, path));
    }),
  );
}
function args(elements: MessageFormatElement[]): string[] {
  return [
    ...new Set(
      elements.flatMap((item) => {
        if (item.type === TYPE.literal || item.type === TYPE.pound) return [];
        if (item.type === TYPE.select || item.type === TYPE.plural)
          return [
            item.value,
            ...Object.values(item.options).flatMap((option) => args(option.value)),
          ];
        if (item.type === TYPE.tag) return [item.value, ...args(item.children)];
        return [item.value];
      }),
    ),
  ].sort();
}

describe("interface language and catalogs", () => {
  it("uses only supported saved preferences; browser/organization inputs are not accepted", () => {
    for (const [value, result] of [
      ["tr", "tr"],
      ["en", "en"],
      [null, "en"],
      [undefined, "en"],
      ["tr-TR", "en"],
      ["Turkish", "en"],
      [{ language: "tr" }, "en"],
    ])
      expect(resolveLanguage(value)).toBe(result);
  });
  it("validates all English and Turkish ICU leaves and identical argument/key sets", () => {
    const en = leaves(english);
    const tr = leaves(turkish);
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), key).not.toBe("");
      expect(tr[key]?.trim(), key).toBeTruthy();
      expect(args(parse(tr[key] ?? "")), key).toEqual(args(parse(value)));
    }
  });
  it("leaves no English sentence in the Turkish catalog except names and shared words", () => {
    // Product and brand names, abbreviations, words spelled the same in Turkish, and the
    // user audit headings the reference keeps in English and the signature validation it paints
    // in Turkish in both interface languages.
    const shared = new Set([
      ...["Avatar", "Webhook", "URL", "KPI", "PDF", "CPQ", "HTML", "iFrame", "Webform", "Normal"],
      ...["Logo", "Modern", "RFM", "3. RFM", "Form", "Arial", "Georgia", "Courier"],
      ...["Alarm", "Twitter", "Google", "Google Ads", "Google Chat", "Microsoft", "Facebook"],
      ...[
        "LinkedIn",
        "TikTok",
        "QuickBooks",
        "Motivator",
        "Kiosk Studio",
        "Canvas",
        "Web",
        "Teamspace",
        "Plan",
      ],
      ...["Blueprint", "Sandbox", "Marketplace", "Signals", "CommandCenter", "Vision"],
      ...["Zia", "SlyteUI", "Motor", "Minimum", "Aa"],
      ...[
        "Custom AI Studio",
        "CEO",
        "Journey Builder",
        "PathFinder",
        "Sankey",
        "Letter",
        "BCC Dropbox",
        "Verdana⌄",
        "Unicode",
      ],
      ...["Audit Information", "Invited By", "Confirmed Time"],
      // The names of the apps, and the row of the menu the reference keeps in English.
      ...["ABM", "VoC", "Incentives", "PRM", "Projects"],
      ...["API", "MCP", "Excel", "XLSX", "CSV", "Kiosk", "CRM", "CRM Teamspace", "CRM API"],
      ...["Teamspace: {name}", "Segment"],
      ...["Id", "ss", "i, ii, iii", "En az bir Gönderen adresini ilişkilendirin."],
    ]);
    const en = leaves(english);
    const tr = leaves(turkish);
    const untranslated = Object.keys(en).filter((key) => {
      const words = en[key]?.replace(/\{[^}]*\}/g, "");
      // The reference's chat panel keeps part of its wording in English in a Turkish window
      // (`e2e/chat-panel.spec.ts`); those leaves stay as they are.
      if (key.startsWith("chat.")) return false;
      // `picklist-names.test.ts` lists the picklist values Turkish spells the same.
      if (key.startsWith("metadata.picklistValues.")) return false;
      // Many countries have the same name in both languages.
      if (key.startsWith("metadata.countries.")) return false;
      // The names of outside clients and the addresses that open them.
      if (/^mcp\.(menu\.|clients\.\w+\.(name|link)$)/.test(key)) return false;
      return tr[key] === en[key] && /\p{L}{2}/u.test(words ?? "") && !shared.has(en[key] ?? "");
    });
    expect(untranslated).toEqual([]);
  });
  it("deep-merges missing/empty/invalid leaves and uses English plural rules", () => {
    const merged = mergeCatalog(english, { common: { actions: { save: "Kaydet" }, selected: "" } });
    expect(merged.fallbacks.has("common.selected")).toBe(true);
    const t = translator("tr", { common: { actions: { save: "Kaydet" } } });
    expect(t("common.actions.save")).toBe("Kaydet");
    expect(t("common.selected", { count: 0 })).toBe("0 records selected");
    expect(t("common.selected", { count: 1 })).toBe("1 record selected");
    expect(t("common.selected", { count: 2 })).toBe("2 records selected");
  });
  it("retries malformed selected ICU and handles absent English keys safely", () => {
    const t = translator("tr", { common: { selected: "{count, plural," } });
    expect(t("common.selected", { count: 2 })).toBe("2 records selected");
    expect(t("absent", { privateValue: "sensitive" })).toBe(SAFE_ERROR);
  });
  it("merges and prepares a language once, however many components ask", () => {
    expect(translator("tr")).toBe(translator("tr"));
    expect(catalog("tr")).toBe(catalog("tr"));
    expect(translator("en")("common.actions.save")).toBe(english.common.actions.save);
    expect(translator("tr")("common.actions.save")).toBe(turkish.common.actions.save);
  });
  it("assembles the same complete namespaces for every language", () => {
    expect(Object.keys(catalog("tr").messages)).toEqual(Object.keys(catalog("en").messages));
  });
});
