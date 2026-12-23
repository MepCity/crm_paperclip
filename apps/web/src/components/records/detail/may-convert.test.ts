import { expect, test } from "vitest";
import type { ClientPermissions } from "@/lib/access";
import { resolveSpec } from "@/lib/access/route-permission";
import { OPERATION_PERMISSIONS } from "@/lib/api/route-permissions";
import { mayConvert } from "./may-convert";

const modules = (flags: object) => flags as ClientPermissions["modules"];

test("the convert tool decides for leads, the right to create invoices for quotes", () => {
  expect(mayConvert("Leads", modules({ Leads: { convert: false } }))).toBe(false);
  expect(mayConvert("Leads", modules({ Leads: { convert: true } }))).toBe(true);
  expect(mayConvert("Leads", undefined)).toBe(true);
  // A member's quote flags always say convert: false; the catalogue knows the tool for leads only.
  const quotes = { convert: false };
  expect(mayConvert("Quotes", modules({ Quotes: quotes, Invoices: { create: true } }))).toBe(true);
  expect(mayConvert("Quotes", modules({ Quotes: quotes, Invoices: { create: false } }))).toBe(
    false,
  );
});

test("the server asks for the same rights as the page", () => {
  const spec = OPERATION_PERMISSIONS["POST /crm/v2.2/{module}/{recordId}/actions/convert"];
  if (!spec) throw new Error("convert is not declared");
  expect(resolveSpec(spec, { params: { module: "Quotes" } })).toEqual({
    allOf: [
      { module: "$module", action: "edit" },
      { module: "Invoices", action: "create" },
    ],
  });
  expect(resolveSpec(spec, { params: { module: "Leads" } })).toEqual({
    allOf: [
      { moduleList: "convert", module: "$module" },
      { module: "Leads", action: "edit" },
    ],
  });
});
