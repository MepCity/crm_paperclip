import { describe, expect, it } from "vitest";
import { customizationChange } from "./customization";

const before = new Map([
  ["f1", "Region"],
  ["r1", "At least 100"],
]);
const run = (command: Record<string, unknown>, after = before) =>
  customizationChange({ expectedRevision: "v1:1", command }, before, after);

describe("customizationChange", () => {
  it("names a created rule or field by the id that is new", () => {
    const after = new Map([...before, ["r2", "City is closed"]]);
    expect(run({ type: "validationRule.save", rule: {} }, after)).toEqual({
      action: "created",
      targetId: "r2",
      targetName: "City is closed",
    });
  });

  it("names a changed, switched or deleted one by its id", () => {
    expect(run({ type: "validationRule.save", ruleId: "r1", rule: {} })?.action).toBe("updated");
    expect(run({ type: "layoutRule.activate", ruleId: "r1", active: false })?.action).toBe(
      "deactivated",
    );
    expect(run({ type: "field.retire", fieldId: "f1" }, new Map())).toEqual({
      action: "deleted",
      targetId: "f1",
      targetName: "Region",
    });
    expect(run({ type: "field.restore", fieldId: "f1" })?.action).toBe("restored");
  });

  it("reports a changed module without a target", () => {
    expect(run({ type: "layout.patch" })).toMatchObject({ action: "updated", targetName: null });
    expect(run({ type: "businessCard.save" })).toMatchObject({
      action: "updated",
      targetName: null,
    });
    expect(customizationChange(null, before, before)).toBeNull();
  });

  it.each([
    "related-records",
    "custom-CustomModule7-Secret_Link",
    "linked-custommodule7-secret_link",
    "linked-field-CustomModule7-Secret_Link",
  ])("records a column change without a list target (%s)", (listId) => {
    for (const type of ["relatedList.columns", "relatedList.sort"])
      expect(run({ type, listId })).toEqual({
        action: "updated",
        targetId: undefined,
        targetName: null,
      });
  });
});
