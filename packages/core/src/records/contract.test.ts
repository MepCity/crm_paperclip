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
      "ADDRESS_PARTS",
      "ADDRESS_PART_ORDER",
      "ALL_MODULES",
      "ALL_VIEWS",
      "AUTO_NUMBER_TOKENS",
      "CURRENCY_FIELD",
      "CriteriaPatternError",
      "DEFAULT_SUBFORM_ROWS",
      "EXCHANGE_RATE_FIELD",
      "FORMULA_ERRORS",
      "FORMULA_FUNCTIONS",
      "FORMULA_RETURN_TYPES",
      "FormulaError",
      "HISTORY_HOURS",
      "HISTORY_MOVED_TO",
      "IMAGE_TYPES",
      "KANBAN_HEADER_STYLES",
      "MAX_ADDRESS_API_NAME",
      "MAX_CARRIED_VIEWS",
      "MAX_FIELD_API_NAME",
      "MAX_FIELD_FILE_BYTES",
      "MAX_FIELD_IMAGES",
      "MAX_FIXED_ROWS",
      "MAX_FORMULA_LENGTH",
      "MAX_LINE_ITEMS",
      "MAX_LINKED_RECORDS",
      "MAX_MULTI_LOOKUPS",
      "MAX_REFRESHING_FORMULAS",
      "MAX_ROLLUP_CRITERIA",
      "MAX_SAVED_FILTERS",
      "MAX_SAVED_FILTER_NAME",
      "MAX_SELECTED_RECORDS",
      "MAX_SUBFORM_COLUMNS",
      "MAX_SUBFORM_ROWS",
      "MAX_VIEW_CRITERIA",
      "MIN_LINE_ITEMS",
      "NOW_DEFAULT",
      "NO_ROLLUP_MODULES",
      "NO_SUBFORM_MODULES",
      "PRICE_RANGES_FIELD",
      "PRICING_MODELS",
      "RECORD_PAGE_SIZES",
      "ROLLUP_FUNCTIONS",
      "SEARCH_RELEVANCE_SORT_FIELD",
      "STAGE_HISTORY_COLUMNS",
      "SUBFORM_COLUMN_TYPES",
      "SUBFORM_TITLE_TYPES",
      "TODAY_DEFAULT",
      "VIEW_ACCESS",
      "VIEW_TABS",
      "WHOLE_READ_PAGE_SIZE",
      "addressPartName",
      "addressPartNames",
      "addressPartsAmong",
      "autoNumberText",
      "baselineFieldId",
      "baselineLayoutId",
      "campaignMemberStatuses",
      "canRollUp",
      "commentsText",
      "compileFormula",
      "computeLineItemTotals",
      "coordinateRange",
      "criteriaFromPattern",
      "criteriaPattern",
      "criteriaRows",
      "currencyDecimals",
      "fieldDefaultValue",
      "fieldFractionDigits",
      "fileNames",
      "findTax",
      "formulaTypeOf",
      "homeAmount",
      "isAddress",
      "isBlankRow",
      "isCalculated",
      "isCheckbox",
      "isCommentList",
      "isEmailAddress",
      "isFileField",
      "isImageField",
      "isJsonArray",
      "isJsonObject",
      "isMultiLookup",
      "isPicklistHistoryModule",
      "isRecordFileId",
      "isSubform",
      "isSystemFieldId",
      "isSystemGiven",
      "isValidPhone",
      "isValidWebsite",
      "joinedPattern",
      "linkedListName",
      "linkedRefs",
      "lookupTargetModules",
      "maxFilesOf",
      "orderedFormulas",
      "organisationTaxes",
      "patternWithRow",
      "patternWithoutRow",
      "priceBookUnitPrice",
      "productLineDefaults",
      "recordComments",
      "recordCurrency",
      "recordFiles",
      "rollupDependents",
      "rollupSource",
      "rollupTakes",
      "rollupType",
      "roundMoneyTwoDecimals",
      "sameValue",
      "shownRows",
      "subformColumns",
      "subformRows",
      "supportsPicklistHistory",
      "taxLabel",
      "withAddressParts",
      "withFormulas",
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
