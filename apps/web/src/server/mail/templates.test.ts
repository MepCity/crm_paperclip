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
const dateTime: FieldDefinition = {
  ...field,
  apiName: "Moment",
  dataType: "datetime",
  formula: undefined,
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
  getRecordService: () => ({ getModule: async () => ({ fields: [field, dateTime] }) }),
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

it("renders requested document values and keeps absent fields empty", async () => {
  const ctx = {
    orgId: "test",
    orgSlug: "test",
    orgName: "Test",
    userId: "user",
    role: "admin" as const,
  };
  const used = new Set(["Leads.Computed", "Leads.Moment:date"]);
  const format = { locale: "tr-TR", timeZone: "Europe/Istanbul", datePattern: "dd.MM.yyyy" };
  const options = { groupFormulaDecimals: true };
  const withDate = await recordTexts(
    ctx,
    "Leads",
    { id: "lead", fields: { Computed: 125000, Moment: "2026-06-12T22:30:00Z" } },
    used,
    format,
    options,
  );
  expect(Object.fromEntries(withDate)).toEqual({
    Computed: "125.000",
    "Moment:date": "13.06.2026",
  });
  const hidden = await recordTexts(ctx, "Leads", { id: "lead", fields: {} }, used, format, options);
  expect(hidden.size).toBe(0);
});
