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
    layout(["info", ["name", "system:Currency", "type"], ["phone", "city"]], ["notes", ["text"]]),
  ],
])("%s arranges nothing", (_name, saved) => {
  expect(isArranged(own, saved)).toBe(false);
});

test.each([
  ["another order", layout(["info", ["type", "name"], ["phone", "city"]])],
  ["another column", layout(["info", ["name"], ["phone", "city", "type"]])],
  ["another section", layout(["info", ["name", "type"], ["phone"]], ["notes", ["text", "city"]])],
  ["one column", layout(["info", ["name", "type", "phone", "city"]])],
  ["a new field in between", layout(["info", ["name", "new", "type"], ["phone", "city"]])],
  ["a field in a new section", layout(["more", ["name"]], ["info", ["type"], ["phone", "city"]])],
  ["an empty column more", layout(["info", ["name", "type"], ["phone", "city"], []])],
])("%s is an arrangement", (_name, saved) => {
  expect(isArranged(own, saved)).toBe(true);
});
