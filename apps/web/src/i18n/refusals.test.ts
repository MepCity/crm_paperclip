import { REFUSAL_CODES } from "@crm/core/errors";
import { expect, it } from "vitest";
import { english, turkish } from "./catalogs";

it("has a text for every reason a definition or a view can be refused", () => {
  for (const { common } of [english, turkish])
    expect(Object.keys(common.refusals).sort()).toEqual([...REFUSAL_CODES].sort());
});
