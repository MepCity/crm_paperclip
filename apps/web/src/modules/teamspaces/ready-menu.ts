"use client";

import { WEB_TAB_FOLDERS } from "@crm/core/web-tabs/model";
import {
  isNavLinkAllowed,
  madeModuleLink,
  type NavLink,
  type NavSection,
} from "@/components/shell/nav";
import { usePermissions } from "@/lib/access";
import { useMadeModules } from "@/lib/made-modules-context";
import { useWebTabLinks } from "@/modules/web-tabs/links-context";

/** Fills a section of the menu with the organization's modules and web tabs, for this person. */
export function useReadyMenu(): (section: NavSection) => NavSection {
  const permissions = usePermissions();
  const made = useMadeModules()
    .filter((module) => !module.hidden)
    .map(madeModuleLink);
  const webTabs = useWebTabLinks();
  const allowed = (links: readonly NavLink[]) =>
    links.filter((link) => isNavLinkAllowed(link, permissions));
  return (section) => ({
    ...section,
    groups: section.groups.map((group) => ({
      ...group,
      links: [
        ...allowed(group.links),
        ...WEB_TAB_FOLDERS.flatMap((folder) => (folder === group.id ? webTabs(folder) : [])),
      ],
    })),
    // The organization's own modules follow the built-in ones, then come Projects as in the
    // reference, and its web tabs last.
    ...(section.links
      ? {
          links: [
            ...allowed([
              ...section.links.filter(({ id }) => id !== "projects"),
              ...made,
              ...section.links.filter(({ id }) => id === "projects"),
            ]),
            ...webTabs("root"),
          ],
        }
      : {}),
  });
}
