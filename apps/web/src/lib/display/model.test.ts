import { describe, expect, it } from "vitest";
import {
  ACCESSIBILITY_KEYS,
  displayAttributes,
  isPersonalPage,
  parseDisplayPatch,
  readDisplaySettings,
  STANDARD,
  withPatch,
} from "./model";

describe("display settings", () => {
  it("reads a stored value and takes what it does not know as the standard", () => {
    expect(readDisplaySettings(null)).toEqual(STANDARD);
    expect(
      readDisplaySettings({ mode: "night", color: "beige", flash: "yes", focusHeight: 5, old: 1 }),
    ).toEqual({ ...STANDARD, mode: "night" });
    expect(readDisplaySettings({ landmarkColors: { main: "red" } }).landmarkColors).toEqual({
      main: "red",
    });
  });

  it("accepts only settings with a known value, and null for the standard", () => {
    expect(parseDisplayPatch({ mode: "auto", flash: true, menu: null })).toEqual({
      mode: "auto",
      flash: true,
      menu: null,
    });
    for (const body of [
      null,
      [],
      {},
      "night",
      { mode: "dusk" },
      { mode: "night", userId: "other" },
      { focusMask: 100 },
      { focusHeight: 100.5 },
      { toString: null },
      { landmarkColors: { main: "url(x)" } },
      { landmarkColors: { aside: "red" } },
      { shortcutKeys: { search: 3 } },
      { shortcutKeys: { search: "a b c d" } },
      { shortcutKeys: { search: "\u0000" } },
      { shortcutKeys: { search: `${"ctrl+".repeat(2000)}s` } },
      { shortcutKeys: { "tab:<b>": "z b" } },
    ])
      expect(parseDisplayPatch(body)).toBeNull();
  });

  it("takes one to three keys for a shortcut, and none to switch it off", () => {
    for (const keys of ["", "/", "z /", "ctrl+shift+s", "g o t"])
      expect(parseDisplayPatch({ shortcutKeys: { search: keys } }), keys).not.toBeNull();
    for (const keys of [" ", "z ", "z  a", "ctrl+", "a b c d"])
      expect(parseDisplayPatch({ shortcutKeys: { search: keys } }), keys).toBeNull();
  });

  it("puts only choices that differ from the standard on the page", () => {
    expect(displayAttributes(STANDARD)).toEqual({});
    expect(displayAttributes(null)).toEqual({});
    expect(
      displayAttributes(
        withPatch(STANDARD, { mode: "night", textSize: "largest", underlineLinks: true }),
      ),
    ).toEqual({ "data-mode": "night", "data-text-size": "largest", "data-underline-links": "" });
  });

  it("brings the standard back with null", () => {
    const changed = withPatch(STANDARD, { flash: true, spacing: "widen" });
    expect(withPatch(changed, { flash: null, spacing: null })).toEqual(STANDARD);
  });

  it("leaves the look out of the accessibility settings", () => {
    expect(ACCESSIBILITY_KEYS).not.toContain("mode");
    expect(ACCESSIBILITY_KEYS).toContain("shortcutKeys");
  });

  it("applies to pages of signed-in people and to none that outsiders open", () => {
    for (const path of ["/crm/acme", "/crm/acme/settings?x=1", "/account/security", "/orgs/new"])
      expect(isPersonalPage(path), path).toBe(true);
    for (const path of ["/", "/sign-in", "/f/abc", "/portal/acme", "/invite/x", "/crmx", ""])
      expect(isPersonalPage(path), path).toBe(false);
  });
});
