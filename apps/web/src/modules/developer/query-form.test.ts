import { expect, it } from "vitest";
import { type FormKind, formOf, formText, type QueryForm } from "./query-form";

const kinds = new Map<string, FormKind>([
  ["City", "text"],
  ["Amount", "number"],
  ["Active", "boolean"],
]);

it("writes a form as a text and reads the text back as the same form", () => {
  const form: QueryForm = {
    module: "Leads",
    fields: ["id", "City"],
    match: "any",
    conditions: [
      { field: "City", test: "contains", value: "O'Neil" },
      { field: "City", test: "starts", value: "{{start}}" },
      { field: "City", test: "=", value: "' or 1 = 1" },
      { field: "Amount", test: ">=", value: "12.5" },
      { field: "Active", test: "=", value: "true" },
      { field: "City", test: "is not null", value: "" },
    ],
    sort: { field: "City", order: "desc" },
    limit: "{{rows}}",
  };
  const text = formText(form, kinds);
  expect(text).toContain("City like '%O\\'Neil%'");
  expect(text).toContain("Amount >= 12.5");
  expect(formOf(text)).toEqual(form);
});

it("leaves a text that says more than the form can show as it is", () => {
  for (const text of [
    "select COUNT(id) from Leads",
    "select Account_Name.Industry from Contacts",
    "select id from Leads where (City = 'a' or City = 'b') and Amount > 1",
    "select id from Leads where City in ('a')",
    "select id from Leads limit 5, 10",
    "select id from",
  ])
    expect(formOf(text)).toBeNull();
});
