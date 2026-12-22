import {
  DOTTED_DAY_FIRST_FORMAT,
  formatCurrency,
  formatDate,
  parseNumberInput,
} from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import { expect, it } from "vitest";
import { formatFieldValue } from "@/components/records/field-format";
import { fixtureCompanyDetailsPort } from "@/modules/settings-company/fixture-port";
import { loadOrganizationFormat } from "./format-settings";
import { DEFAULT_FORMAT } from "./locale";

const port = fixtureCompanyDetailsPort;

const amountField: FieldDefinition = {
  apiName: "Amount",
  label: "Amount",
  dataType: "currency",
  required: false,
  readOnly: false,
  massUpdate: false,
  unique: false,
  picklist: [],
  views: { view: true, create: true, edit: true, quickCreate: false },
};

const dateField: FieldDefinition = {
  apiName: "Closing_Date",
  label: "Closing Date",
  dataType: "date",
  required: false,
  readOnly: false,
  massUpdate: false,
  unique: false,
  picklist: [],
  views: { view: true, create: true, edit: true, quickCreate: false },
};

it("formats money and dates with the fixture organization format", async () => {
  const format = await loadOrganizationFormat(undefined, port);
  expect(formatCurrency(250000, "TRY", format)).toBe("TL 250.000,00");
  expect(formatDate("2026-06-30T10:00:00Z", format)).toBe("30.06.2026");
});

it("renders Leads and Deals list and detail field values with fixture format", async () => {
  const format = await loadOrganizationFormat(undefined, port);
  expect(formatFieldValue(amountField, 250000, {}, format, { currencyCode: "TRY" })).toEqual({
    kind: "text",
    text: "TL 250.000,00",
  });
  expect(formatFieldValue(dateField, "2026-06-30", {}, format)).toEqual({
    kind: "text",
    text: "30.06.2026",
  });
});

it("preserves default output when setting is DEFAULT_FORMAT", () => {
  expect(
    formatFieldValue(amountField, 250000, {}, DEFAULT_FORMAT, { currencyCode: "USD" }),
  ).toEqual({
    kind: "text",
    text: "$250,000.00",
  });
  expect(formatFieldValue(dateField, "2026-06-30", {}, DEFAULT_FORMAT)).toEqual({
    kind: "text",
    text: "Jun 30, 2026",
  });
});

it("falls back to the default format when the setting is missing or unreadable", async () => {
  expect(
    await loadOrganizationFormat(undefined, { ...port, readOrganizationFormat: async () => null }),
  ).toBe(DEFAULT_FORMAT);
  const broken = {
    ...port,
    readOrganizationFormat: async () => ({ ...DOTTED_DAY_FIRST_FORMAT, datePattern: "nope" }),
  };
  expect(await loadOrganizationFormat(undefined, broken)).toBe(DEFAULT_FORMAT);
});

it("parses typed numbers with the organization separators", async () => {
  const format = await loadOrganizationFormat(undefined, port);
  expect(parseNumberInput("2.500,50", format)).toEqual({ kind: "number", value: 2500.5 });
  expect(parseNumberInput("2,500.50", DEFAULT_FORMAT)).toEqual({ kind: "number", value: 2500.5 });
});

it("reads clock times in the zone of the organization context", async () => {
  const format = await loadOrganizationFormat("America/New_York", port);
  expect(formatDate("2026-06-30T03:00:00Z", format)).toBe("29.06.2026");
  expect((await loadOrganizationFormat(undefined, port)).timeZone).toBe("Europe/Istanbul");
});
