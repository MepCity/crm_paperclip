import type { FieldDefinition } from "@crm/core/records";
import { expect, it, vi } from "vitest";
import { recordTexts } from "./templates";

const field: FieldDefinition = {
  apiName: "Computed",
  label: "Computed",
  dataType: "double",
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
  formula: { expression: "81250.5", blank: "zero" },
};

vi.mock("@crm/core", async (original) => ({
  ...(await original<typeof import("@crm/core")>()),
  userNameMap: async () => new Map(),
}));
vi.mock("@crm/core/masking", async (original) => ({
  ...(await original<typeof import("@crm/core/masking")>()),
  masksTemplates: async () => false,
}));
vi.mock("@/lib/records", () => ({
  getRecordService: () => ({ getModule: async () => ({ fields: [field] }) }),
}));
vi.mock("@/server/translations/shown-names", () => ({
  shownTranslations: async () => undefined,
}));

it("keeps the original ungrouped decimal text in record merge fields", async () => {
  const ctx = {
    orgId: "test",
    orgSlug: "test",
    orgName: "Test",
    userId: "user",
    role: "admin" as const,
  };
  const texts = await recordTexts(
    ctx,
    "Leads",
    { id: "lead", fields: { Computed: 81250.5 } },
    new Set(["Leads.Computed"]),
    { locale: "tr-TR", timeZone: "UTC" },
  );
  expect(texts.get("Computed")).toBe("81250,5");
});
