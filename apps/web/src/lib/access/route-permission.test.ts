import {
  administratorPermissions,
  buildAccessSnapshot,
  type ProfilePermissions,
  standardPermissions,
} from "@crm/core/access";
import { describe, expect, it } from "vitest";
import { permissionAllows, REQUEST_MODULE } from "./route-permission";

function snapshot(kind: "administrator" | "standard") {
  return buildAccessSnapshot({
    orgId: "o",
    userId: "u",
    version: 1,
    profile: {
      id: "p",
      kind,
      permissions: kind === "administrator" ? administratorPermissions() : standardPermissions(),
    },
    fieldRows: [],
    roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId: "u", roleId: "r", profileId: "p" }],
    groupMembers: [],
    defaults: [],
    rules: [],
  });
}

describe("feeds feature permission", () => {
  it("is refused (403 path) without features.feeds.view and allowed with it", () => {
    const perms = standardPermissions();
    perms.features.feeds = { view: false, post: false };
    const denied = buildAccessSnapshot({
      orgId: "o",
      userId: "u",
      version: 1,
      profile: { id: "p", kind: "standard", permissions: perms },
      fieldRows: [],
      roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "u", roleId: "r", profileId: "p" }],
      groupMembers: [],
      defaults: [],
      rules: [],
    });
    expect(permissionAllows(denied, { feature: "feeds", action: "view" })).toBe(false);
    expect(permissionAllows(denied, { feature: "feeds", action: "post" })).toBe(false);
    expect(permissionAllows(snapshot("standard"), { feature: "feeds", action: "post" })).toBe(true);
  });
});

describe("importing notes", () => {
  const importNotes = { moduleList: "importModules", module: REQUEST_MODULE } as const;
  const request = { params: { module: "Notes" } };
  const allows = (change: (perms: ProfilePermissions) => void) => {
    const perms = standardPermissions();
    change(perms);
    return permissionAllows({ ...snapshot("standard"), permissions: perms }, importNotes, request);
  };
  it("needs the notes feature and an import right", () => {
    expect(
      allows((perms) => {
        perms.importModules = ["Leads"];
      }),
    ).toBe(true);
    expect(
      allows((perms) => {
        perms.importModules = [];
      }),
    ).toBe(false);
    expect(
      allows((perms) => {
        perms.importModules = ["Leads"];
        perms.features.notes = { ...perms.features.notes, view: false };
      }),
    ).toBe(false);
  });
  it("offers no notes export", () => {
    expect(
      permissionAllows(
        snapshot("standard"),
        { moduleList: "exportModules", module: REQUEST_MODULE },
        request,
      ),
    ).toBe(false);
  });
});

describe("permissionAllows", () => {
  const std = snapshot("standard");
  const admin = snapshot("administrator");
  it("exempt declarations always pass", () => {
    expect(permissionAllows(std, { public: "x" })).toBe(true);
    expect(permissionAllows(std, { memberOnly: "x" })).toBe(true);
  });
  it("administrators pass everything, standard users lack admin keys", () => {
    expect(permissionAllows(admin, { admin: "userManagement" })).toBe(true);
    expect(permissionAllows(std, { admin: "userManagement" })).toBe(false);
    expect(permissionAllows(std, { admin: "moduleCustomization" })).toBe(false);
  });
  it("resolves the request module case-insensitively", () => {
    const req = { params: { module: "leads" } };
    expect(permissionAllows(std, { module: REQUEST_MODULE, action: "view" }, req)).toBe(true);
    expect(
      permissionAllows(
        std,
        { module: REQUEST_MODULE, action: "view" },
        { params: { module: "Nope" } },
      ),
    ).toBe(false);
  });
  it("combines allOf", () => {
    expect(
      permissionAllows(std, {
        allOf: [{ module: "Leads", action: "view" }, { admin: "dataManagement" }],
      }),
    ).toBe(false);
  });
});

describe("record-store modules outside the catalogue", () => {
  const request = (module: string) => ({ params: { module } });
  const declared = { module: REQUEST_MODULE, action: "view" as const };
  it("follow their parent module for a standard profile", () => {
    const std = snapshot("standard");
    for (const module of ["DealHistory", "Contact_Roles", "Campaign_Members"])
      expect(permissionAllows(std, declared, request(module))).toBe(true);
  });
  it("are refused when the parent module is not viewable", () => {
    const perms = standardPermissions();
    perms.modules.Deals = { ...perms.modules.Deals, view: false };
    perms.modules.Campaigns = { ...perms.modules.Campaigns, view: false };
    const denied = buildAccessSnapshot({
      orgId: "o",
      userId: "u",
      version: 1,
      profile: { id: "p", kind: "standard", permissions: perms },
      fieldRows: [],
      roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "u", roleId: "r", profileId: "p" }],
      groupMembers: [],
      defaults: [],
      rules: [],
    });
    for (const module of ["DealHistory", "Contact_Roles", "Campaign_Members"])
      expect(permissionAllows(denied, declared, request(module))).toBe(false);
    expect(permissionAllows(denied, declared, request("Unknown_Module"))).toBe(false);
  });
});

describe("renaming a project template", () => {
  it("needs the right to delete projects, as deleting the template does", () => {
    const perms = standardPermissions();
    perms.modules.Projects = { view: true, create: true, edit: true, delete: false };
    const access = { ...snapshot("standard"), permissions: perms };
    const may = (module: string, action: "edit" | "delete") =>
      permissionAllows(access, { module, action });
    expect(may("Projects", "edit")).toBe(true);
    expect(may("Project_Templates", "delete")).toBe(false);
    expect(may("Project_Templates", "edit")).toBe(false);
    perms.modules.Projects = { view: true, create: false, edit: false, delete: true };
    expect(may("Project_Templates", "edit")).toBe(true);
  });
});
