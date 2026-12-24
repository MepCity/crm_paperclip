import type { TeamspaceItem } from "@crm/core/teamspaces/model";
import { describe, expect, it } from "vitest";
import type { NavLink, NavSection } from "@/components/shell/nav";
import { Icons } from "@/components/ui/icon";
import { menuBlocks, sectionItems } from "./menu";

const link = (id: string): NavLink => ({
  id,
  label: id,
  href: () => `/${id}`,
  icon: Icons.folder,
  match: "prefix",
});
const section: Pick<NavSection, "groups" | "links"> = {
  groups: [
    { id: "sales", label: "Sales", icon: Icons.folder, links: [link("leads"), link("deals")] },
    { id: "activities", label: "Activities", icon: Icons.folder, links: [link("tasks")] },
  ],
  links: [link("products"), link("Made")],
};
const shape = (space?: { id: string; items: TeamspaceItem[] | null; known: string[] }) =>
  menuBlocks(section, space).map((block) => [
    block.kind === "folder" ? (block.name ?? block.id) : "-",
    ...block.links.map(({ id }) => id),
  ]);
const ready = [
  ["sales", "leads", "deals"],
  ["activities", "tasks"],
  ["-", "products", "Made"],
];

describe("menu of a teamspace", () => {
  it("is the ready-made menu without a teamspace, unchanged, and after an empty change", () => {
    expect(shape()).toEqual(ready);
    expect(shape({ id: "default", items: null, known: [] })).toEqual(ready);
    const items = sectionItems(section);
    expect(shape({ id: "default", items, known: ["leads"] })).toEqual(ready);
  });

  it("shows only what the person may open, once, without empty folders", () => {
    const items: TeamspaceItem[] = [
      { kind: "link", id: "tasks" },
      { kind: "folder", id: "a", name: "Secret", links: ["invoices"] },
      { kind: "link", id: "products" },
      { kind: "folder", id: "b", name: "Team", links: ["deals", "invoices"] },
    ];
    expect(shape({ id: "x", items, known: [] })).toEqual([
      ["-", "tasks", "products"],
      ["Team", "deals"],
    ]);
  });

  it("adds later modules to the ready-made menu, but not those somebody took out", () => {
    const items: TeamspaceItem[] = [{ kind: "link", id: "leads" }];
    const known = ["leads", "deals", "tasks", "products"];
    expect(shape({ id: "default", items, known })).toEqual([["-", "leads", "Made"]]);
    expect(shape({ id: "x", items, known: [] })).toEqual([["-", "leads"]]);
  });

  it("keeps a team module in its own teamspace, even without an entry there", () => {
    const homes = { Made: { teamspaceId: "x" } };
    const ids = (space?: Parameters<typeof menuBlocks>[1]) =>
      menuBlocks(section, space, homes).flatMap(({ links }) => links.map(({ id }) => id));
    expect(ids()).not.toContain("Made");
    expect(ids({ id: "default", items: [{ kind: "link", id: "Made" }], known: [] })).not.toContain(
      "Made",
    );
    expect(ids({ id: "x", items: [{ kind: "link", id: "tasks" }], known: [] })).toEqual([
      "tasks",
      "Made",
    ]);
    const placed = { kind: "folder" as const, id: "a", name: "Team", links: ["Made", "tasks"] };
    expect(ids({ id: "x", items: [placed], known: [] })).toEqual(["Made", "tasks"]);
  });
});
