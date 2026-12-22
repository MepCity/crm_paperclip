import { formatDate } from "@crm/core/format";
import { expect, test } from "vitest";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { formatFieldValue } from "./field-format";

const format = DEFAULT_FORMAT;

function textField(
  apiName: string,
  dataType: "text" | "integer" | "currency" | "boolean" | "date" | "datetime",
) {
  return {
    apiName,
    label: apiName,
    dataType,
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
    views: { view: true, create: true, edit: true, quickCreate: false },
  };
}

test("integer and boolean match list cell string rendering", () => {
  const integer = formatFieldValue(textField("n", "integer"), 12_345, {}, format);
  expect(integer).toEqual({ kind: "text", text: "12345" });
  const booleanTrue = formatFieldValue(textField("b", "boolean"), true, {}, format);
  expect(booleanTrue).toEqual({ kind: "text", text: "Yes" });
  const booleanFalse = formatFieldValue(textField("b2", "boolean"), false, {}, format);
  expect(booleanFalse).toEqual({ kind: "text", text: "No" });
});

test("currency always carries a code: the supplied one, else the home currency", () => {
  const field = textField("amount", "currency");
  const plain = formatFieldValue(field, 1200.5, {}, format);
  expect(plain.kind).toBe("text");
  if (plain.kind === "text") {
    expect(plain.text).toBe("TRY\u00a01,200.50");
  }

  const usd = formatFieldValue(field, 1200.5, {}, format, { currencyCode: "USD" });
  expect(usd.kind).toBe("text");
  if (usd.kind === "text") {
    expect(usd.text).toContain("1,200.50");
    expect(usd.text).toContain("$");
  }
});

test("date renders the calendar day with the shared formatter and no clock", () => {
  const rendered = formatFieldValue(textField("Date_of_Birth", "date"), "2026-02-15", {}, format);
  expect(rendered).toEqual({ kind: "text", text: formatDate("2026-02-15", format) });
  if (rendered.kind === "text") expect(rendered.text).not.toContain(":");
  expect(formatFieldValue(textField("Date_of_Birth", "date"), null, {}, format)).toEqual({
    kind: "empty",
  });
});

test("multiselectpicklist formats options as comma-separated labels and empty arrays as empty", () => {
  const field = {
    apiName: "Tax",
    label: "Tax",
    dataType: "multiselectpicklist" as const,
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
    views: { view: true, create: true, edit: true, quickCreate: false },
    picklist: [
      { storedValue: "Sales Tax", displayValue: "Sales Tax - 0 %" },
      { storedValue: "Vat", displayValue: "Vat - 20 %" },
    ],
  };
  const empty = formatFieldValue(field, [], {}, format);
  expect(empty).toEqual({ kind: "empty" });

  const single = formatFieldValue(field, ["Vat"], {}, format);
  expect(single).toEqual({ kind: "text", text: "Vat - 20 %" });

  const multi = formatFieldValue(field, ["Sales Tax", "Vat"], {}, format);
  expect(multi).toEqual({ kind: "text", text: "Sales Tax - 0 %, Vat - 20 %" });
});

test("a record the viewer cannot see is neutral text, never a link", () => {
  const field = { apiName: "Who_Id", label: "Name", dataType: "lookup" } as never;
  const value = { module: "Leads", id: "restricted:abc", name: "No access" };
  expect(formatFieldValue(field, value, {}, DEFAULT_FORMAT)).toEqual({
    kind: "text",
    text: "No access",
  });
});
