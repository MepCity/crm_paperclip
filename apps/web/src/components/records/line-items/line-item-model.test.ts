import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { describe, expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import {
  EMPTY_HEADER,
  emptyRow,
  headerToValues,
  type LineRow,
  liveTotals,
  rowsFromValue,
  rowsToValue,
  validateLineItems,
} from "./line-item-model";

const DOTTED = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
const TAXES = [
  { name: "Sales Tax", percentage: 0 },
  { name: "Vat", percentage: 20 },
];
const product = { module: "Products", id: "p1", name: "Widget" };
const row = (over: Partial<LineRow>): LineRow => ({
  ...emptyRow(),
  product,
  quantity: "2",
  listPrice: "100",
  ...over,
});

describe("line item model", () => {
  it("computes live totals with percent + amount discounts, VAT, header discount, adjustment", () => {
    const rows = [
      row({ discountMode: "percent", discountValue: "10", taxes: ["Vat"] }),
      row({ discountMode: "amount", discountValue: "20" }),
      row({ quantity: "1", listPrice: "50" }),
    ];
    const live = liveTotals(
      rows,
      {
        discountMode: "amount",
        discountValue: "10",
        taxes: [],
        adjustment: "-0,5",
      },
      DOTTED,
      TAXES,
    );
    // r1: 200-20=180 +36 vat=216; r2: 200-20=180; r3: 50 → sub 446; -10 + -0.5 = 435.5
    expect(live.totals?.Sub_Total).toBe(446);
    expect(live.totals?.Grand_Total).toBe(435.5);
    expect(live.lines[0]?.Net_Total).toBe(216);
  });

  it("recomputes when a quantity changes", () => {
    const first = liveTotals([row({})], EMPTY_HEADER, DOTTED, TAXES).totals?.Grand_Total;
    const second = liveTotals([row({ quantity: "3" })], EMPTY_HEADER, DOTTED, TAXES).totals
      ?.Grand_Total;
    expect([first, second]).toEqual([200, 300]);
  });

  it("round-trips rows and header to the record shape", () => {
    const value = rowsToValue(
      [row({ discountMode: "percent", discountValue: "5", taxes: ["Vat"] })],
      DOTTED,
      TAXES,
    );
    expect(value[0]).toMatchObject({ Discount_Percentage: 5, Quantity: 2, List_Price: 100 });
    expect(rowsFromValue(value, DOTTED)[0]).toMatchObject({
      discountMode: "percent",
      discountValue: "5",
      taxes: ["Vat"],
    });
    expect(
      headerToValues({ ...EMPTY_HEADER, discountMode: "percent", discountValue: "3" }, DOTTED),
    ).toMatchObject({
      Discount: 0,
      Discount_Percentage: 3,
    });
  });

  it("preserves a stored amount when writing its row and rejects newly rounded digits", () => {
    const price = Number("1000000000000000100");
    const stored = [{ id: "line-1", Product_Name: product, Quantity: 2, List_Price: price }];
    const [original] = rowsFromValue(stored, DOTTED, stored);
    if (!original) throw new Error("Missing line");
    const edited = { ...original, description: "Updated description" };
    expect(validateLineItems([edited], EMPTY_HEADER, DOTTED)).toEqual({});
    expect(rowsToValue([edited], DOTTED, TAXES)[0]).toMatchObject({
      id: "line-1",
      List_Price: price,
      Description: "Updated description",
    });
    const rounded = { ...edited, listPrice: "1000000000000000101" };
    expect(validateLineItems([rounded], EMPTY_HEADER, DOTTED)["[0].List_Price"]).toBeTruthy();
    const copied = rowsFromValue([{ ...stored[0], id: "line-2" }], DOTTED, stored);
    expect(validateLineItems(copied, EMPTY_HEADER, DOTTED)["[0].List_Price"]).toBeTruthy();
  });

  it("validates required lines, product and quantity", () => {
    expect(validateLineItems([], EMPTY_HEADER, DOTTED)).toEqual({
      "": "Add at least one line item.",
    });
    expect(
      validateLineItems([row({ product: null })], EMPTY_HEADER, DOTTED)["[0].Product_Name"],
    ).toBeTruthy();
    expect(
      validateLineItems([row({ quantity: "0" })], EMPTY_HEADER, DOTTED)["[0].Quantity"],
    ).toBeTruthy();
    expect(
      validateLineItems([row({ discountValue: "500" })], EMPTY_HEADER, DOTTED)["[0].Discount"],
    ).toBeTruthy();
    expect(validateLineItems([row({})], EMPTY_HEADER, DOTTED)).toEqual({});
  });

  it("reads quantity, price, discount and adjustment in the organization notation", () => {
    const typed = [row({ quantity: "2.500", listPrice: "12,5", discountValue: "1.250,50" })];
    const header = { ...EMPTY_HEADER, adjustment: "-1.000,25" };
    expect(validateLineItems(typed, header, DOTTED)).toEqual({});
    expect(rowsToValue(typed, DOTTED, TAXES)[0]).toMatchObject({
      Quantity: 2500,
      List_Price: 12.5,
    });
    expect(liveTotals(typed, header, DOTTED, TAXES).totals?.Grand_Total).toBe(28_999.25);
  });

  it("reports text that is not a number instead of saving another number", () => {
    for (const text of ["1.23.4", "abc", "1,2,3"]) {
      expect(
        validateLineItems([row({ quantity: text })], EMPTY_HEADER, DOTTED)["[0].Quantity"],
      ).toBeTruthy();
      expect(
        validateLineItems([row({ listPrice: text })], EMPTY_HEADER, DOTTED)["[0].List_Price"],
      ).toBeTruthy();
      expect(
        validateLineItems([row({})], { ...EMPTY_HEADER, adjustment: text }, DOTTED).Adjustment,
      ).toBeTruthy();
    }
  });

  it("refuses a grand total below zero on the adjustment, in the interface language", () => {
    const header = { ...EMPTY_HEADER, adjustment: "-99999" };
    expect(validateLineItems([row({})], header, DOTTED).Adjustment).toBe(
      "The grand total cannot be below zero. Lower the negative adjustment.",
    );
    expect(validateLineItems([row({})], header, DOTTED, translator("tr")).Adjustment).toBe(
      "Genel toplam sıfırın altına inemez. Eksi düzeltmeyi azaltın.",
    );
    expect(validateLineItems([row({})], { ...EMPTY_HEADER, adjustment: "-200" }, DOTTED)).toEqual(
      {},
    );
  });

  it("shows a stored value so that reading it back gives the same number", () => {
    const value = rowsToValue(
      [row({ quantity: "1234,5", listPrice: "0,000123456" })],
      DOTTED,
      TAXES,
    );
    const again = rowsFromValue(value, DOTTED);
    expect(again[0]).toMatchObject({ quantity: "1234,5", listPrice: "0,000123456" });
    expect(rowsToValue(again, DOTTED, TAXES)[0]).toMatchObject({
      Quantity: 1234.5,
      List_Price: 0.000123456,
    });
  });
});
