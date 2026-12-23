import { expect, test } from "vitest";
import { profileDescription } from "./profile-description";

test("translates a seeded description and keeps one that someone wrote", () => {
  const t = (key: string) => `tr:${key}`;
  expect(
    profileDescription(
      { kind: "standard", description: "All permissions except administrative privileges." },
      t,
    ),
  ).toBe("tr:access.profiles.systemDescription.standard");
  expect(profileDescription({ kind: "standard", description: "Sales team" }, t)).toBe("Sales team");
  expect(profileDescription({ kind: "custom", description: null }, t)).toBe("");
});
