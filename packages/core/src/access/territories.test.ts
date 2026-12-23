import { describe, expect, it } from "vitest";
import { administratorPermissions, standardPermissions } from "./catalogue";
import { buildAccessSnapshot, canOnRecord, recordLevel } from "./evaluate";
import type { AccessData, AccessTerritoryRow } from "./types";

const roles = [
  { id: "top", name: "Top", parentRoleId: null, shareWithPeers: false },
  { id: "rep", name: "Rep", parentRoleId: "top", shareWithPeers: false },
];
const people = ["boss", "lead", "north", "south", "outsider"];
const territory = (
  id: string,
  parentId: string | null,
  over: Partial<AccessTerritoryRow> = {},
): AccessTerritoryRow => ({
  id,
  parentId,
  managerId: null,
  memberIds: [],
  permission: "read",
  ...over,
});
// world (boss) -> country (no manager) -> north (lead manages, "north" is a member)
//                                      -> south ("south" is a member, no manager)
const tree = [
  territory("world", null, { managerId: "boss" }),
  territory("country", "world"),
  territory("north", "country", { managerId: "lead", memberIds: ["north"] }),
  territory("south", "country", { memberIds: ["south"], permission: "read_write_delete" }),
];
const snapshot = (userId: string, over: Partial<AccessData> = {}) =>
  buildAccessSnapshot({
    orgId: "org",
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: [],
    roles,
    members: people.map((id) => ({ userId: id, roleId: "rep", profileId: "p" })),
    groupMembers: [],
    defaults: [{ module: "Accounts", level: "private" }],
    rules: [],
    territories: tree,
    ...over,
  });
const level = (userId: string, ids: string[], over?: Partial<AccessData>) =>
  recordLevel(snapshot(userId, over), "Accounts", "somebody", ids);

describe("access through territories", () => {
  it("gives everybody in the territory its permission", () => {
    expect(level("north", ["north"])).toBe("read");
    expect(level("south", ["south"])).toBe("read_write_delete");
    expect(level("south", ["north"])).toBe("none");
    expect(level("outsider", ["north", "south"])).toBe("none");
    expect(level("north", [])).toBe("none");
  });
  it("lets the manager write where the members only read", () => {
    expect(level("lead", ["north"])).toBe("read_write");
    const own = tree.map((row) =>
      row.id === "north" ? { ...row, permission: "read_write_delete" as const } : row,
    );
    expect(level("lead", ["north"], { territories: own })).toBe("read_write_delete");
  });
  it("lets people above read, and run a territory that has no manager", () => {
    expect(level("boss", ["north"])).toBe("read");
    expect(level("boss", ["south"])).toBe("read_write_delete");
    expect(level("boss", ["country"])).toBe("read_write");
    expect(snapshot("boss").managedTerritoryIds).toEqual(
      new Set(["world", "country", "north", "south"]),
    );
    expect(snapshot("lead").managedTerritoryIds).toEqual(new Set(["north"]));
    expect(snapshot("south").managedTerritoryIds).toEqual(new Set());
  });
  it("takes the best of several and never less than the owner gives", () => {
    expect(level("south", ["north", "south"])).toBe("read_write_delete");
    expect(recordLevel(snapshot("north"), "Accounts", "north", ["north"])).toBe(
      "read_write_delete",
    );
  });
  it("passes a manager over who left the organization", () => {
    const members = people
      .filter((id) => id !== "lead")
      .map((id) => ({ userId: id, roleId: "rep", profileId: "p" }));
    expect(level("boss", ["north"], { members })).toBe("read_write");
    expect(level("lead", ["north"], { members })).toBe("none");
  });
  it("never opens a module that the profile closes", () => {
    const permissions = standardPermissions();
    permissions.modules.Accounts = { view: true, create: false, edit: false, delete: false };
    const reader = snapshot("south", {
      profile: { id: "p", kind: "custom", permissions },
    });
    expect(canOnRecord(reader, "Accounts", "view", "somebody", ["south"])).toBe(true);
    expect(canOnRecord(reader, "Accounts", "edit", "somebody", ["south"])).toBe(false);
  });
  it("changes nothing without territories", () => {
    const without = snapshot("south", { territories: [] });
    expect(without.territoryLevels).toBeUndefined();
    expect(recordLevel(without, "Accounts", "somebody", ["south"])).toBe("none");
    const admin = snapshot("boss", {
      profile: { id: "p", kind: "administrator", permissions: administratorPermissions() },
    });
    expect(recordLevel(admin, "Accounts", "somebody", [])).toBe("read_write_delete");
  });
});

describe("territories in groups and sharing rules", () => {
  const shared = (kind: "territory" | "territory_and_subordinates") => ({
    groupMembers: [{ groupId: "g", kind, memberId: "country" }],
    rules: [
      {
        id: "r",
        module: "Accounts",
        sourceKind: "role" as const,
        sourceId: "top",
        targetKind: "group" as const,
        targetId: "g",
        level: "read" as const,
      },
    ],
    members: [
      ...people.map((id) => ({ userId: id, roleId: "rep", profileId: "p" })),
      { userId: "somebody", roleId: "top", profileId: "p" },
    ],
  });
  it("shares with the people of the territory, and of those below it only when asked", () => {
    expect(level("south", [], shared("territory"))).toBe("none");
    expect(level("south", [], shared("territory_and_subordinates"))).toBe("read");
    expect(level("lead", [], shared("territory_and_subordinates"))).toBe("read");
    expect(level("boss", [], shared("territory_and_subordinates"))).toBe("none");
    expect(snapshot("south", shared("territory_and_subordinates")).groupIds).toEqual(
      new Set(["g"]),
    );
  });
  it("gives nothing once the territories are switched off", () => {
    expect(
      level("south", ["south"], { ...shared("territory_and_subordinates"), territories: [] }),
    ).toBe("none");
  });
});
