import { expect, test } from "vitest";
import { quotesListPageConfig } from "./list-config";

test("the Quotes Actions menu has only the reference entries, without mass changes", () => {
  const actions = quotesListPageConfig.inventory?.actions ?? [];
  expect(actions.map((item) => item.id)).toEqual([
    "tags",
    "drafts",
    "client-script",
    "export",
    "print",
  ]);
  expect(actions.find((item) => item.id === "client-script")?.laterModule).toBe("M11");
});
