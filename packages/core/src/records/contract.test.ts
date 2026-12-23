import type { FieldValue, RecordServiceFactory } from "@crm/core/records";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { OrgContext } from "../tenancy/types";

type JsonValue =
  | string
  | number
  | boolean
  | null
  | { [key: string]: JsonValue }
  | readonly JsonValue[];

// Compile-time assertions: Date, bigint and undefined never become field values.
type IsFieldValue<T> = T extends FieldValue ? true : false;
const invalidValues: [IsFieldValue<Date>, IsFieldValue<bigint>, IsFieldValue<undefined>] = [
  false,
  false,
  false,
];

// Client-facing helpers must not load a runtime service.
import * as records from "@crm/core/records";

describe("record port type boundary", () => {
  it("exports types without loading a runtime service", () => {
    expect(Object.keys(records).sort()).toEqual([
      "CURRENCY_FIELD",
      "CriteriaPatternError",
      "EXCHANGE_RATE_FIELD",
      "KANBAN_HEADER_STYLES",
      "MAX_LINE_ITEMS",
      "MAX_VIEW_CRITERIA",
      "MIN_LINE_ITEMS",
      "NOW_DEFAULT",
      "PRICE_RANGES_FIELD",
      "PRICING_MODELS",
      "TODAY_DEFAULT",
      "VIEW_ACCESS",
      "baselineFieldId",
      "baselineLayoutId",
      "campaignMemberStatuses",
      "commentsText",
      "computeLineItemTotals",
      "coordinateRange",
      "criteriaFromPattern",
      "criteriaPattern",
      "criteriaRows",
      "currencyDecimals",
      "fieldDefaultValue",
      "fieldFractionDigits",
      "findTax",
      "homeAmount",
      "isCommentList",
      "isJsonArray",
      "isJsonObject",
      "isSystemFieldId",
      "isValidPhone",
      "isValidWebsite",
      "joinedPattern",
      "lookupTargetModules",
      "newOrganisationTaxes",
      "organisationTaxes",
      "patternWithRow",
      "patternWithoutRow",
      "priceBookUnitPrice",
      "productLineDefaults",
      "recordComments",
      "recordCurrency",
      "roundMoneyTwoDecimals",
      "taxLabel",
    ]);
  });

  it("uses an explicit organization context and JSON-compatible field values", () => {
    expectTypeOf<Parameters<RecordServiceFactory>>().toEqualTypeOf<[ctx: OrgContext]>();
    expectTypeOf<FieldValue>().toExtend<JsonValue>();
    expect(invalidValues).toEqual([false, false, false]);
    const values: FieldValue[] = [
      null,
      "Lead 001",
      "9007199254740993",
      "2026-01-01T00:00:00.000Z",
      42,
      12.5,
      true,
      { module: "Contacts", id: "synthetic-reference" },
    ];
    expect(JSON.parse(JSON.stringify(values))).toEqual(values);
  });
});
