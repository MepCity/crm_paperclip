import { describe, expect, it } from "vitest";
import {
  conflictOf,
  createMatcher,
  isReserved,
  keyNames,
  keysInUse,
  PAUSE_MS,
  pressOf,
  STANDARD_KEYS,
} from "./shortcuts";

const key = (name: string, held: Partial<KeyboardEvent> = {}) =>
  pressOf({ key: name, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...held });

describe("keyboard shortcuts", () => {
  it("writes a pressed key without regard to capitals", () => {
    expect(key("Z")).toBe("z");
    expect(key("İ")).toBe("i");
    expect(key("L", { shiftKey: true })).toBe("shift+l");
    expect(key("?", { shiftKey: true })).toBe("?");
    expect(key("/", { shiftKey: true })).toBe("/");
    expect(key("s", { metaKey: true })).toBe("ctrl+s");
    expect(key("S", { ctrlKey: true, shiftKey: true })).toBe("ctrl+shift+s");
    expect(key(" ")).toBe("space");
    expect(key("Shift", { shiftKey: true })).toBeNull();
  });

  it("follows keys pressed one after the other", () => {
    const matcher = createMatcher(() => STANDARD_KEYS);
    expect(matcher.press("z", 0)).toEqual({ action: null, waiting: true });
    expect(matcher.press("/", 100)).toEqual({ action: "showShortcuts", waiting: false });
    expect(matcher.press("/", 200)).toEqual({ action: "search", waiting: false });
  });

  it("starts over after a wrong key and after a pause", () => {
    const matcher = createMatcher(() => STANDARD_KEYS);
    matcher.press("z", 0);
    expect(matcher.press("q", 10).action).toBeNull();
    expect(matcher.press("t", 20).action).toBeNull();
    matcher.press("z", 100);
    expect(matcher.press("z", 110).waiting).toBe(true);
    expect(matcher.press("t", 120).action).toBe("tab:Tasks");
    matcher.press("z", 1000);
    expect(matcher.press("t", 1001 + PAUSE_MS).action).toBeNull();
  });

  it("never answers an action without keys", () => {
    const matcher = createMatcher(() => keysInUse({ search: "" }));
    expect(matcher.press("/", 0).action).toBeNull();
  });

  it("finds keys that stand in each other's way", () => {
    const keys = keysInUse({});
    expect(conflictOf(keys, "edit", "z c")).toBe("createRecord");
    expect(conflictOf(keys, "edit", "z")).toBe("showShortcuts");
    expect(conflictOf(keys, "edit", "/ a")).toBe("search");
    expect(conflictOf(keys, "edit", "z e")).toBeNull();
    expect(conflictOf(keys, "edit", "")).toBeNull();
  });

  it("has standard keys that work and do not collide", () => {
    for (const [action, keys] of Object.entries(STANDARD_KEYS)) {
      expect(conflictOf(STANDARD_KEYS, action, keys), action).toBeNull();
      expect(isReserved(keys), action).toBe(false);
    }
  });

  it("refuses keys of the browser and prints the others", () => {
    for (const keys of ["ctrl+w", "ctrl+t", "tab", "z f5", "alt+f4"])
      expect(isReserved(keys), keys).toBe(true);
    // Zooming, pressing a button and scrolling stay as they are.
    for (const keys of ["ctrl+shift+plus", "ctrl+-", "ctrl+0", "space", "z arrowdown", "end"])
      expect(isReserved(keys), keys).toBe(true);
    expect(keyNames("ctrl+s")).toEqual([["Ctrl", "S"]]);
    expect(keyNames("z /")).toEqual([["Z"], ["/"]]);
    expect(keyNames("")).toEqual([]);
  });
});
