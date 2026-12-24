import {
  DEFAULT_TEAMSPACE,
  type TeamspaceItem,
  type TeamspaceMenu,
} from "@crm/core/teamspaces/model";
import type { NavLink, NavSection } from "@/components/shell/nav";
import { Icons } from "@/components/ui/icon";

/** Folders, and rows of links between them, from top to bottom. */
export type MenuBlock =
  | {
      kind: "folder";
      id: string;
      /** The name somebody gave it, or the label of a ready-made folder to translate. */
      name?: string;
      label: string;
      icon: NavLink["icon"];
      links: readonly NavLink[];
    }
  | { kind: "links"; id: string; links: readonly NavLink[] };

type Section = Pick<NavSection, "groups" | "links">;
export const sectionLinks = ({ groups, links }: Section): NavLink[] => [
  ...groups.flatMap((group) => group.links),
  ...(links ?? []),
];
/** The ready-made menu as the items of a teamspace, to begin changing it from. */
export const sectionItems = ({ groups, links }: Section): TeamspaceItem[] => [
  ...groups.map((group) => ({
    kind: "folder" as const,
    id: group.id,
    name: "",
    links: group.links.map(({ id }) => id),
  })),
  ...(links ?? []).map(({ id }) => ({ kind: "link" as const, id })),
];

/**
 * The menu of one teamspace. `section` holds what this person may open, so an entry that is not
 * in it stays out whatever the teamspace says.
 */
export function menuBlocks(
  section: Section,
  space?: Pick<TeamspaceMenu, "id" | "items" | "known">,
  /** The teamspace each team module stands in; it is in no other. */
  homes: Readonly<Record<string, { teamspaceId: string }>> = {},
): MenuBlock[] {
  const here = space?.id ?? DEFAULT_TEAMSPACE;
  const away = ({ id }: NavLink) => homes[id] !== undefined && homes[id].teamspaceId !== here;
  const blocks: MenuBlock[] = [];
  const add = (links: readonly NavLink[]) => {
    if (!links.length) return;
    const last = blocks.at(-1);
    if (last?.kind === "links") last.links = [...last.links, ...links];
    else blocks.push({ kind: "links", id: `links ${links[0]?.id}`, links });
  };
  if (!space?.items) {
    for (const { id, label, icon, links } of section.groups)
      if (links.length) blocks.push({ kind: "folder", id, label, icon, links });
    add((section.links ?? []).filter((link) => !away(link)));
    return blocks;
  }
  const left = new Map(sectionLinks(section).map((link) => [link.id, link]));
  const take = (id: string): NavLink[] => {
    const link = left.get(id);
    left.delete(id);
    return link && !away(link) ? [link] : [];
  };
  for (const item of space.items) {
    if (item.kind === "link") {
      add(take(item.id));
      continue;
    }
    const links = item.links.flatMap(take);
    const group = section.groups.find(({ id }) => id === item.id);
    if (links.length)
      blocks.push({
        kind: "folder",
        id: item.id,
        ...(item.name ? { name: item.name } : {}),
        label: group?.label ?? item.id,
        icon: group?.icon ?? Icons.folder,
        links,
      });
  }
  // A team module whose entry somebody took out of its teamspace stands below everything.
  add([...left.keys()].filter((id) => homes[id]?.teamspaceId === here).flatMap(take));
  // A module or web tab made after the ready-made menu was changed joins it by itself.
  if (space.id === DEFAULT_TEAMSPACE) {
    const known = new Set(space.known);
    add([...left.values()].filter((link) => !known.has(link.id) && !away(link)));
  }
  return blocks;
}
