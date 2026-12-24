import { expect, it } from "vitest";
import { getModuleScreens } from "@/modules/registry";
import { PRINT_MODULES, supportsPrint } from "./print-modules";

it("prints the records and lists of every module with a record page", () => {
  expect(new Set(PRINT_MODULES).size).toBe(PRINT_MODULES.length);
  for (const { apiName } of getModuleScreens())
    expect([apiName, supportsPrint(apiName)]).toEqual([apiName, true]);
  expect(supportsPrint("Notes")).toBe(false);
});
