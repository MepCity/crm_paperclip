import { describe, expect, it } from "vitest";
import { buttonSizeClass, buttonSizes, buttonStyles } from "./button-styles";

describe("button styles", () => {
  it("exposes the full set of style variants", () => {
    expect(Object.keys(buttonStyles).sort()).toEqual(
      [
        "avatar",
        "danger",
        "ghost",
        "icon",
        "primary",
        "rail",
        "railIcon",
        "recordNavigation",
        "recordPrimary",
        "recordSecondary",
        "recordSelector",
        "relatedAction",
        "secondary",
        "selection",
        "success",
        "unsavedDialogLeave",
        "unsavedDialogStay",
      ].sort(),
    );
  });

  it("exposes the full set of sizes", () => {
    expect(Object.keys(buttonSizes).sort()).toEqual(
      [
        "actions",
        "avatar",
        "compact",
        "cardSelector",
        "pageAction",
        "pageSelector",
        "formAction",
        "listFilter",
        "listIcon",
        "listSelection",
        "listToolbar",
        "md",
        "popup",
        "record",
        "relatedAction",
        "selectUserFooter",
        "selector",
        "settings",
        "sm",
        "splitArrow",
        "splitPrimary",
        "toolbar",
      ].sort(),
    );
  });

  it("uses intrinsic widths and counts the border in the form and record action padding", () => {
    for (const size of ["formAction", "record"] as const) {
      expect(buttonSizeClass("primary", size)).toContain("px-(--size-form-action-padding-inline)");
      expect(buttonSizeClass("recordSecondary", size)).toContain(
        "px-[calc(var(--size-form-action-padding-inline)-1px)]",
      );
      expect(buttonSizeClass("secondary", size)).not.toMatch(/(^| )(min-)?w-/);
    }
    expect(buttonSizes.popup).toBe(buttonSizes.relatedAction);
    expect(buttonSizes.popup).not.toMatch(/(^| )(min-)?w-/);
  });
});
