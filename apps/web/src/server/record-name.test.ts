import { expect, test } from "vitest";
import { getModuleScreens } from "@/modules/registry";
import { recordName } from "./record-name";

test("every module names its records by the field its list links, never by their id", () => {
  const screens = getModuleScreens();
  expect(screens.length).toBeGreaterThan(16);
  for (const { apiName, list } of screens)
    expect([
      apiName,
      recordName(apiName, { id: "1", fields: { [list.linkField ?? ""]: "Named" } }),
    ]).toEqual([apiName, "Named"]);
});
