import { readdirSync, readFileSync } from "node:fs";
import { parse } from "@babel/parser";
import { ValidationError } from "@crm/core/errors";
import { computeLineItemTotals, type LineItemInput } from "@crm/core/records/line-items";
import { expect, it } from "vitest";
import { turkish } from "@/i18n/catalogs";
import { localizedFieldErrors } from "./error-language";

const line: LineItemInput = {
  Product_Name: { module: "Products", id: "1" },
  Quantity: 1,
  List_Price: 10,
};

it("gives every inventory total refusal its own Turkish text and keeps the English detail", () => {
  const cases = [
    [() => computeLineItemTotals([]), "Add between 1 and 200 line items."],
    [
      () =>
        computeLineItemTotals(
          Array.from({ length: 201 }, () => line),
          {},
          "Items",
          { allowEmpty: true },
        ),
      "Add between 0 and 200 line items.",
    ],
    [() => computeLineItemTotals([{ ...line, Product_Name: null }]), "This field is required."],
    [
      () => computeLineItemTotals([{ ...line, Quantity: 0 }]),
      "Quantity must be greater than 0 with at most 9 decimals.",
    ],
    [() => computeLineItemTotals([{ ...line, List_Price: -1 }]), "List price cannot be negative."],
    [
      () => computeLineItemTotals([{ ...line, List_Price: 0.1234567891 }]),
      "List price can have at most 9 decimals.",
    ],
    [
      () => computeLineItemTotals([{ ...line, Discount_Percentage: 101 }]),
      "Discount must be between 0 and 100 percent.",
    ],
    [
      () => computeLineItemTotals([{ ...line, Discount: 11 }]),
      "Discount must be between 0 and the line total.",
    ],
    [
      () => computeLineItemTotals([{ ...line, Line_Tax: [{ name: "Tax", percentage: -1 }] }]),
      "Choose a listed tax.",
    ],
    [
      () => computeLineItemTotals([line], { Discount_Percentage: 101 }),
      "Discount must be between 0 and 100 percent.",
    ],
    [
      () => computeLineItemTotals([line], { Discount: 11 }),
      "Discount must be between 0 and the sub total.",
    ],
    [() => computeLineItemTotals([line], { Adjustment: NaN }), "Enter a number."],
    [
      () => computeLineItemTotals([line], { Adjustment: -11 }),
      "The grand total cannot be below zero. Lower the negative adjustment.",
    ],
  ] as const;
  for (const [run, english] of cases) {
    try {
      run();
      expect.unreachable("Expected the calculation to be refused.");
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      if (!(error instanceof ValidationError)) throw error;
      expect(Object.values(error.fieldErrors).flat()).toContain(english);
      for (const [field, messages] of Object.entries(error.fieldErrors)) {
        const localized = localizedFieldErrors(error, "tr")[field];
        for (const [index, message] of messages.entries()) {
          const key = error.fieldErrorTexts?.[field]?.[index]?.key;
          expect(key).toBeTruthy();
          expect(turkish.serverErrors.messages).toHaveProperty(key ?? "");
          expect(localized?.[index]).not.toBe(message);
          expect(localized?.[index]).not.toBe(turkish.serverErrors.field.invalid);
        }
      }
    }
  }
});

type Syntax = {
  type?: string;
  name?: string;
  value?: unknown;
  callee?: Syntax;
  arguments?: Syntax[];
  elements?: Syntax[];
  properties?: Syntax[];
  consequent?: Syntax;
  alternate?: Syntax;
  loc?: { start: { line: number } };
};

function visitSyntax(value: unknown, visit: (node: Syntax) => void) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const child of value) visitSyntax(child, visit);
    return;
  }
  const node = value as Syntax;
  if (node.type) visit(node);
  for (const [key, child] of Object.entries(node)) if (key !== "loc") visitSyntax(child, visit);
}

function unkeyedText(node: Syntax | undefined): boolean {
  if (!node) return false;
  switch (node.type) {
    case "StringLiteral":
      return typeof node.value === "string" && /\s/.test(node.value);
    case "TemplateLiteral":
      return true;
    case "ObjectExpression":
      return node.properties?.some((entry) => unkeyedText(entry.value as Syntax)) ?? false;
    case "ArrayExpression":
      return node.elements?.some(unkeyedText) ?? false;
    case "ConditionalExpression":
      return unkeyedText(node.consequent) || unkeyedText(node.alternate);
    default:
      return false;
  }
}

it("keeps record validation messages keyed and their Turkish texts populated", () => {
  const root = new URL("../../../../../packages/core/src/records/", import.meta.url);
  const failures: string[] = [];
  for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    const source = readFileSync(new URL(file, root), "utf-8");
    const { program } = parse(source, { sourceType: "module", plugins: ["typescript"] });
    visitSyntax(program, (node) => {
      const args = node.arguments;
      const callee = node.callee?.name;
      if (!args) return;
      if (
        (node.type === "NewExpression" &&
          (callee === "ValidationError" || callee === "ConflictError")) ||
        (node.type === "CallExpression" && callee === "fail")
      ) {
        if (args.some(unkeyedText))
          failures.push(`${file}:${node.loc?.start.line} has an unkeyed message`);
      }
      if (node.type === "CallExpression" && callee === "errorText") {
        const key = args[0]?.value;
        if (
          typeof key === "string" &&
          !Object.hasOwn(turkish.serverErrors.messages, key) &&
          !Object.hasOwn(turkish.serverErrors.codes, key)
        )
          failures.push(`${file}:${node.loc?.start.line} is missing ${key}`);
      }
    });
  }
  expect(failures).toEqual([]);
});
