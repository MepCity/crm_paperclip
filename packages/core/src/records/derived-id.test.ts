import { expect, it } from "vitest";
import { derivedId } from "./derived-id";

it("gives the same uuid for the same parts only", () => {
  const id = derivedId("journey", "event", "a");
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(derivedId("journey", "event", "a")).toBe(id);
  expect(derivedId("journey", "eventa")).not.toBe(derivedId("journey", "event", "a"));
  expect(derivedId("ab", "c")).not.toBe(derivedId("a", "bc"));
});
