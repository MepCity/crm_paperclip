import type { FieldDefinition, ModuleMetadata, RecordData } from "@crm/core/records";
import { expect, test, vi } from "vitest";
import { getModuleScreens } from "../registry";
import type { HeaderConfirmRequest } from "../types";
import { quotesScreenDefinition } from "./definition";
import { quotesListPageConfig } from "./list-config";
import { buildQuotesFilterGroups } from "./list-filters";
import { QUOTES_FORM_SYSTEM_FIELDS, quotesFormRules } from "./quotes-form-rules";
import { isQuoteInlineEditable } from "./quotes-inline-edit";
import { quotesRecordHeaderIdentity } from "./quotes-record-header";
import { quotesRelatedLists } from "./quotes-related-lists";

const field = (apiName: string, extra: Partial<FieldDefinition> = {}): FieldDefinition => ({
  apiName,
  label: apiName,
  dataType: "text",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
  ...extra,
});

test("definition is registered with navigation and no portrait", () => {
  expect(quotesScreenDefinition).toMatchObject({
    apiName: "Quotes",
    tab: "Quotes",
    pluralLabel: "Quotes",
    navigation: { id: "quotes", group: "flat" },
  });
  expect(quotesScreenDefinition.detail.hasPortrait).toBe(false);
  expect(getModuleScreens().some((d) => d.apiName === "Quotes")).toBe(true);
});

test("list config", () => {
  expect(quotesListPageConfig).toMatchObject({
    module: "Quotes",
    linkField: "Subject",
    createLabel: "Create Quote",
    pinnedViews: ["All Quotes"],
  });
  // The reference Quotes list menu has no mass transfer, delete or update.
  expect(quotesListPageConfig.inventory?.actions.map((action) => action.id)).toEqual([
    "tags",
    "drafts",
    "client-script",
    "export",
    "print",
  ]);
});

test("filters list system rows and field rows", () => {
  const groups = buildQuotesFilterGroups({
    fields: [
      field("Subject", { label: "Subject" }),
      field("Line", { label: "Line", dataType: "subform" }),
    ],
    users: [],
    linkField: "Subject",
    currencyCode: "TRY",
  });
  expect(groups.map((g) => g.id)).toEqual(["system", "fields", "related"]);
  expect(groups[0]?.items).toHaveLength(5);
  const fields = groups[1]?.items ?? [];
  expect(fields.find((i) => i.label === "Subject")?.editor).toBeDefined();
  expect(fields.find((i) => i.label === "Line")?.disabled).toBe(true);
});

test("form rules keep the line-item section for the shared editor", () => {
  expect(quotesFormRules.omittedSections).toBeUndefined();
  expect((quotesFormRules.defaultValues as () => unknown)()).toEqual({
    Quote_Stage: "Draft",
    Carrier: "FedEX",
  });
});

test("detail sections skip the subform field", () => {
  const metadata: ModuleMetadata = {
    apiName: "Quotes",
    singularLabel: "Quote",
    pluralLabel: "Quotes",
    fields: [field("Subject"), field("Items", { dataType: "subform" })],
    businessCardFields: [],
    layout: [
      {
        label: "Quote Information",
        columnCount: 2,
        columns: [["Subject", "Items"], []],
        fields: ["Subject", "Items"],
      },
    ],
  };
  const record: RecordData = { id: "r1", fields: { Subject: "A", Items: [] } };
  const sections = quotesScreenDefinition.detail.sections(metadata, record);
  expect(sections[0]?.fields.map((f) => f.field.apiName)).toEqual(["Subject"]);
});

test("inline edit excludes system and subform fields", () => {
  expect(isQuoteInlineEditable(field("Quote_Number"))).toBe(false);
  expect(isQuoteInlineEditable(field("Billing_Address"))).toBe(false);
  expect(isQuoteInlineEditable(field("Items", { dataType: "subform" }))).toBe(false);
  expect(QUOTES_FORM_SYSTEM_FIELDS).toContain("Grand_Total");
  expect(isQuoteInlineEditable(field("Subject"))).toBe(true);
});

test("record header uses the subject", () => {
  expect(quotesRecordHeaderIdentity({ id: "1", fields: { Subject: "S" } }).title).toBe("S");
  expect(quotesRecordHeaderIdentity({ id: "1", fields: {} }).title).toBe("");
});

test("related lists follow the reference order", () => {
  expect(quotesRelatedLists.map((l) => l.title)).toEqual([
    "Notes",
    "Connected Records",
    "Sales Orders",
    "Attachments",
    "Open Activities",
    "Closed Activities",
    "Emails",
  ]);
  const open = quotesRelatedLists.find((list) => list.id === "open-activities");
  expect(open?.upperControls?.map((control) => control.id)).toEqual(["add-new"]);
});

test("header commands include convert with both targets, print preview, and edit", async () => {
  const record: RecordData = { id: "q1", fields: { Subject: "Quote 1" } };
  let confirmedRequest: HeaderConfirmRequest | null = null;
  const navigate = vi.fn();
  const convertTo = vi.fn().mockResolvedValue("inv-99");

  const commands = quotesScreenDefinition.detail.buildHeaderCommands?.(record, {
    editHref: "/crm/test/tab/Quotes/q1/edit",
    printHref: "/crm/test/tab/Quotes/q1/print",
    orgSlug: "test",
    navigate,
    confirm: (req) => {
      confirmedRequest = req;
    },
    save: vi.fn(),
    convertTo,
    convertTargets: ["Sales_Orders", "Invoices"],
  });

  expect(commands).toBeDefined();
  expect(commands?.map((c) => c.id)).toEqual(["convert", "print-preview", "edit"]);
  const convertCommand = commands?.find((c) => c.id === "convert");
  expect(convertCommand?.menu?.map((item) => item.label)).toEqual(["Sales Order", "Invoice"]);

  convertCommand?.menu?.[1]?.onAction();
  const request = confirmedRequest as unknown as HeaderConfirmRequest;
  expect(request).toMatchObject({
    title: "Convert Quote",
    confirmLabel: "Convert",
  });

  await request.onConfirm();
  expect(convertTo).toHaveBeenCalledWith("Invoices");
  expect(navigate).toHaveBeenCalledWith("/crm/test/tab/Invoices/inv-99");
});

test("a quote with nothing left to convert to has no Convert button", () => {
  const commands = quotesScreenDefinition.detail.buildHeaderCommands?.(
    { id: "q1", fields: {} },
    {
      editHref: "/edit",
      navigate: vi.fn(),
      confirm: vi.fn(),
      save: vi.fn(),
      convertTo: vi.fn(),
      convertTargets: [],
    },
  );
  expect(commands?.map((command) => command.id)).toEqual(["edit"]);
});

test("converting a quote again names the invoice made before and still converts", async () => {
  const account = { module: "Accounts", id: "a1", name: "Acme" };
  const record: RecordData = { id: "q1", fields: { Subject: "Quote 1", Account_Name: account } };
  const earlier: RecordData = {
    id: "inv-1",
    fields: { Subject: "Quote 1", Account_Name: account, Invoice_Number: "31" },
  };
  let request: HeaderConfirmRequest | null = null;
  const convertTo = vi.fn().mockResolvedValue("inv-2");
  const commands = quotesScreenDefinition.detail.buildHeaderCommands?.(record, {
    editHref: "/crm/test/tab/Quotes/q1/edit",
    orgSlug: "test",
    navigate: vi.fn(),
    confirm: (req) => {
      request = req;
    },
    save: vi.fn(),
    convertTo,
    convertTargets: ["Sales_Orders", "Invoices"],
    findRecords: vi.fn().mockResolvedValue([earlier]),
  });
  await commands?.find((c) => c.id === "convert")?.menu?.[1]?.onAction();
  const asked = request as unknown as HeaderConfirmRequest;
  expect(asked.message).toBe(
    "An invoice was already created from this quote. Do you want to convert it again?",
  );
  expect(asked.links).toEqual([{ label: "31 · Quote 1", href: "/crm/test/tab/Invoices/inv-1" }]);
  await asked.onConfirm();
  expect(convertTo).toHaveBeenCalledTimes(1);
});

test("the More menu names this module, not Accounts", () => {
  const labels = quotesScreenDefinition.detail
    .moreOptions({ onClone: vi.fn(), onDelete: vi.fn() })
    .flatMap((group) => group.items.map((item) => item.label));
  expect(labels).toContain("Organize Quote Details");
  expect(labels).not.toContain("Organize Account Details");
});
