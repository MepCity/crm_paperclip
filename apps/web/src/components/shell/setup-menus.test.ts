import type { ClientPermissions } from "@crm/core/access";
import { describe, expect, it } from "vitest";
import { moduleSetup } from "./setup-menus";

type Admin = ClientPermissions["admin"];
const person = (
  admin: Partial<Admin>,
  over: { kind?: "administrator" | "custom"; team?: "administrator" | "manager" } = {},
) =>
  ({
    profile: { kind: over.kind ?? "custom" },
    admin,
    teamModules: over.team
      ? { CustomModule1: { profile: over.team, teamspaceId: "t", asks: false } }
      : {},
  }) as unknown as ClientPermissions;
const ids = (module: string, permissions: ClientPermissions | null) =>
  moduleSetup(module, permissions).flatMap(({ entries }) => entries.map(({ id }) => id));
const SHAPE = ["fields", "layouts", "buttons"];

describe("the menu of a module", () => {
  it("offers a page only to somebody who may use it", () => {
    expect(ids("Leads", null)).toEqual([]);
    expect(ids("Leads", person({}))).toEqual([]);
    expect(ids("Leads", person({ manageAutomation: true, manageWebforms: true }))).toEqual([]);
    expect(ids("Leads", person({ moduleCustomization: true }))).toEqual([
      ...SHAPE,
      ...["canvas", "wizards", "layoutRules", "validationRules"],
    ]);
    const all = { moduleCustomization: true, manageAutomation: true, manageWebforms: true };
    expect(ids("Leads", person(all, { kind: "administrator" }))).toEqual([
      ...SHAPE,
      ...["canvas", "wizards", "webforms", "layoutRules", "validationRules", "clientScripts"],
      ...["workflowRules", "assignmentRules", "blueprint", "approvals", "connected"],
    ]);
    expect(ids("Vendors", person(all))).toContain("webforms");
    expect(ids("CustomModule1", person(all))).toContain("webforms");
    expect(ids("CustomModule1", person(all, { team: "manager" }))).not.toContain("webforms");
    expect(ids("Accounts", person(all))).not.toContain("webforms");
  });

  it("offers profiles and users to the administrators of a team module", () => {
    expect(ids("CustomModule1", person({}, { team: "administrator" }))).toEqual([
      ...["profiles", "users", ...SHAPE],
      ...["layoutRules", "validationRules"],
    ]);
    const wide = { moduleCustomization: true, manageAutomation: true };
    expect(ids("CustomModule1", person(wide, { team: "manager" }))).toEqual([]);
    // A module of the whole organization has neither.
    expect(ids("CustomModule1", person(wide))).not.toContain("profiles");
  });
});
