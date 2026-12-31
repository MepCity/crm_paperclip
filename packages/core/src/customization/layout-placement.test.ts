import { expect, test } from "vitest";
import { isArranged } from "./layout-placement";
import type { LayoutDefinition } from "./types";

const layout = (...sections: [id: string, ...columns: string[][]][]): LayoutDefinition => ({
  id: "default",
  label: "Standard",
  isDefault: true,
  sections: sections.map(([id, ...columns]) => ({
    id,
    label: id,
    columnCount: columns.length,
    columns,
    fields: columns.flat(),
  })),
});
const CURRENCY = "system:Currency";
const RATE = "system:Exchange_Rate";
const currency = [CURRENCY, RATE];
/** "phone" stands for the amount of the module, "fee" for one that was added. */
const fields = ["phone", "fee"].map((id) => ({ id, dataType: "currency" as const }));
const own = layout(["info", ["name", "type"], ["phone", "city"]], ["notes", ["text"]]);

test.each([
  ["itself", own],
  ["a new field at the end", layout(["info", ["name", "type", "new"], ["phone", "city"]])],
  ["a field taken out", layout(["info", ["type"], ["phone", "city"]], ["notes", ["text"]])],
  [
    "a new section",
    layout(["more", ["new"]], ["info", ["name", "type"], ["phone", "city"]], ["notes", ["text"]]),
  ],
  [
    "fields that the system placed",
    layout(["info", ["name", "type"], ["phone", ...currency, "city"]], ["notes", ["text"]]),
  ],
  [
    "the amount beside such fields taken out",
    layout(["info", ["name", "type"], [...currency, "city"]], ["notes", ["text"]]),
  ],
  [
    "such fields after an added amount that comes first",
    layout(["info", ["name", "type", "fee", ...currency], ["phone", "city"]], ["notes", ["text"]]),
  ],
  [
    "an amount added since",
    layout(["info", ["name", "type", "fee"], ["phone", ...currency, "city"]], ["notes", ["text"]]),
  ],
  [
    "system fields at the end",
    layout(["info", ["name", "type", "system:Score"], ["phone", "city"]]),
  ],
])("%s arranges nothing", (_name, saved) => {
  expect(isArranged(own, saved, fields)).toBe(false);
});

test.each([
  ["another order", layout(["info", ["type", "name"], ["phone", "city"]])],
  ["another column", layout(["info", ["name"], ["phone", "city", "type"]])],
  ["another section", layout(["info", ["name", "type"], ["phone"]], ["notes", ["text", "city"]])],
  ["one column", layout(["info", ["name", "type", "phone", "city"]])],
  ["a new field in between", layout(["info", ["name", "new", "type"], ["phone", "city"]])],
  ["a field in a new section", layout(["more", ["name"]], ["info", ["type"], ["phone", "city"]])],
  ["a currency moved above", layout(["info", ["name", "type"], [...currency, "phone", "city"]])],
  ["a currency moved below", layout(["info", ["name", "type"], ["phone", "city", ...currency]])],
  ["a currency moved across", layout(["info", ["name", ...currency, "type"], ["phone", "city"]])],
  ["a currency moved alone", layout(["info", ["name", "type"], [CURRENCY, "phone", RATE, "city"]])],
  ["an empty column more", layout(["info", ["name", "type"], ["phone", "city"], []])],
])("%s is an arrangement", (_name, saved) => {
  expect(isArranged(own, saved, fields)).toBe(true);
});
