"use client";

import type { WebTabFolder, WebTabLink } from "@crm/core/web-tabs/model";
import { createContext, type ReactNode, useContext } from "react";
import type { NavLink } from "@/components/shell/nav";
import { Icons } from "@/components/ui/icon";
import { moduleTabPath } from "@/lib/crm-paths";

const WebTabsContext = createContext<readonly WebTabLink[]>([]);

/** The web tabs the reader's profile opens. */
export function WebTabsProvider({
  tabs,
  children,
}: {
  tabs: readonly WebTabLink[];
  children: ReactNode;
}) {
  return <WebTabsContext.Provider value={tabs}>{children}</WebTabsContext.Provider>;
}

/** Their menu rows in one folder of the menu, or below the folders. */
export function useWebTabLinks(): (folder: WebTabFolder) => NavLink[] {
  const tabs = useContext(WebTabsContext);
  return (folder) =>
    tabs
      .filter((tab) => tab.folder === folder)
      .map(({ id, name }) => ({
        id: `web-tab:${id}`,
        label: name,
        icon: Icons.globe,
        href: (slug) => moduleTabPath(slug, "WebTabs", id),
        match: "exact",
      }));
}
