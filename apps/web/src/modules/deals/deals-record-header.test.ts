import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { expect, test } from "vitest";
import { recordFormat } from "@/lib/records/record-format";
import { valueText } from "@/lib/records/value-text";
import { dealsRecordHeaderIdentity, formatDealHeaderAmount } from "./deals-record-header";
import { dealField, dealRecord } from "./test-metadata";

const format = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
const amountField = dealField("Amount", { dataType: "currency" });
const lira = {
  symbol: "TL",
  prefixSymbol: true,
  decimalPlaces: 2,
  exchangeRate: 1,
  isActive: true,
};

test("builds the record header using the home currency", () => {
  const result = dealsRecordHeaderIdentity(
    dealRecord({ Deal_Name: "Big Enterprise Deal", Amount: 50000 }),
    { format },
  );
  expect(result.title).toBe("Big Enterprise Deal");
  expect(result.subtitle).toBe("TL 50.000,00");
  expect(result.hasPortrait).toBe(false);
  expect(result.recordNavigation).toBe(false);
});

test("omits subtitle when Amount is empty, null, or undefined so no dash is rendered", () => {
  expect(dealsRecordHeaderIdentity(dealRecord({ Deal_Name: "Sample Deal", Amount: null }))).toEqual(
    {
      title: "Sample Deal",
      hasPortrait: false,
      recordNavigation: false,
    },
  );

  expect(dealsRecordHeaderIdentity(dealRecord({ Deal_Name: "Sample Deal" }))).toEqual({
    title: "Sample Deal",
    hasPortrait: false,
    recordNavigation: false,
  });

  expect(dealsRecordHeaderIdentity(dealRecord({ Deal_Name: "Sample Deal", Amount: "" }))).toEqual({
    title: "Sample Deal",
    hasPortrait: false,
    recordNavigation: false,
  });
});

test.each([format, { ...format, currencies: { TRY: lira } }])(
  "formats a negative amount the same in the header and record fields",
  (options) => {
    const record = dealRecord({ Deal_Name: "Sample Deal", Amount: -5000 });
    const subtitle = dealsRecordHeaderIdentity(record, { format: options }).subtitle;
    expect(subtitle).toBe("-TL 5.000,00");
    expect(subtitle).toBe(valueText(amountField, -5000, {}, recordFormat(options, record.fields)));
  },
);

test("uses the record currency and its symbol position", () => {
  const currencies = {
    TRY: lira,
    USD: { ...lira, symbol: "$" },
    EUR: { ...lira, symbol: "EUR", prefixSymbol: false },
  };
  const options = { format: { ...format, currencies } };
  expect(
    dealsRecordHeaderIdentity(dealRecord({ Amount: 12500, Currency: "USD" }), options).subtitle,
  ).toBe("$12.500,00");
  expect(
    dealsRecordHeaderIdentity(dealRecord({ Amount: 12500, Currency: "EUR" }), options).subtitle,
  ).toBe("12.500,00 EUR");
});

test("omits non-numeric amounts and can display a stored numeric string", () => {
  expect(formatDealHeaderAmount("not-a-number", format)).toBeUndefined();
  expect(formatDealHeaderAmount("12500", format)).toBe("TL 12.500,00");
});
