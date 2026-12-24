import { describe, expect, it } from "vitest";
import { type HierarchySettings, peopleTree, wouldCircle } from "./hierarchy";

// ceo -> manager -> rep ; ceo -> sales
const roles = [
  { id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: true },
  { id: "manager", name: "Manager", parentRoleId: "ceo", shareWithPeers: false },
  { id: "rep", name: "Rep", parentRoleId: "manager", shareWithPeers: false },
  { id: "sales", name: "Sales", parentRoleId: "ceo", shareWithPeers: true },
];
const person = (userId: string, roleId: string, reportsTo: string | null = null) => ({
  ...{ userId, roleId, reportsTo },
});
// Lines that contradict the roles: the representative leads the manager.
const members = [
  person("ada", "ceo"),
  person("bo", "manager", "cem"),
  person("cem", "rep", "deniz"),
  person("deniz", "sales"),
  person("ece", "sales"),
  person("filiz", "rep", "ece"),
];
const tree = (hierarchy?: HierarchySettings, rows = members) =>
  peopleTree({ ...(hierarchy ? { hierarchy } : {}), roles, members: rows });
const below = (one: ReturnType<typeof tree>, id: string) => [...one.below(id)].sort();
const REPORTING = { kind: "reporting", unmanaged: "administrators" } as const;
const SUPERIORS = { kind: "reporting", unmanaged: "superiors" } as const;

describe("who is below a person", () => {
  it("follows the roles and overlooks the managers by default", () => {
    const one = tree();
    expect(below(one, "ada")).toEqual(["bo", "cem", "deniz", "ece", "filiz"]);
    expect(below(one, "bo")).toEqual(["cem", "filiz"]);
    expect(below(one, "deniz")).toEqual([]);
    expect(one.peers("deniz")).toEqual(["ece"]);
    expect(one.managers("cem")).toEqual(["bo"]);
    expect(one.managers("ada")).toEqual([]);
    expect([...one.roleAndBelow("manager")].sort()).toEqual(["bo", "cem", "filiz"]);
  });

  it("follows the managers through every level, whatever the roles are", () => {
    const one = tree(REPORTING);
    expect(below(one, "ada")).toEqual([]);
    expect(below(one, "deniz")).toEqual(["bo", "cem"]);
    expect(below(one, "cem")).toEqual(["bo"]);
    expect(below(one, "bo")).toEqual([]);
    expect(one.peers("deniz")).toEqual([]);
    expect(one.managers("bo")).toEqual(["cem"]);
    expect(one.chain("bo")).toEqual(["cem", "deniz"]);
    expect(one.managers("deniz")).toBe("administrators");
    expect([...one.roleAndBelow("sales")].sort()).toEqual(["bo", "cem", "deniz", "ece", "filiz"]);
    expect([...one.roleAndBelow("manager")]).toEqual(["bo"]);
  });

  it("gives people without a manager, and theirs, to the roles above when asked to", () => {
    const one = tree(SUPERIORS);
    expect(below(one, "ada")).toEqual(["bo", "cem", "deniz", "ece", "filiz"]);
    // The people below the manager's role all have a manager.
    expect(below(one, "bo")).toEqual([]);
    expect(one.managers("ece")).toEqual(["ada"]);
  });

  it("never puts anybody below themselves or below their reports", () => {
    // The boss has the lower role: by roles alone, the boss would belong to the report.
    const rows = [person("boss", "rep"), person("report", "manager", "boss")];
    const one = tree(SUPERIORS, rows);
    expect(below(one, "boss")).toEqual(["report"]);
    expect(below(one, "report")).toEqual([]);
    expect(one.managers("boss")).toEqual([]);
  });

  it("survives a stored circle and a manager who is gone", () => {
    const rows = [person("a", "rep", "b"), person("b", "rep", "a"), person("c", "rep", "gone")];
    const one = tree(REPORTING, rows);
    expect(below(one, "a")).toEqual([]);
    expect(one.chain("a")).toEqual(["b"]);
    expect(one.managers("c")).toBe("administrators");
  });

  it("answers for nobody unknown", () => {
    expect(below(tree(REPORTING), "nobody")).toEqual([]);
    expect(below(tree(), "nobody")).toEqual([]);
  });
});

it("tells a circle from a line", () => {
  expect(wouldCircle(members, "deniz", "bo")).toBe(true);
  expect(wouldCircle(members, "deniz", "deniz")).toBe(true);
  expect(wouldCircle(members, "deniz", "ece")).toBe(false);
  expect(wouldCircle(members, "bo", "ada")).toBe(false);
});
