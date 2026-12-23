"use client";

import { DEFAULT_TEAMSPACE, type MyTeamspaces } from "@crm/core/teamspaces/model";
import { createContext, type ReactNode, useContext } from "react";

const TeamspacesContext = createContext<MyTeamspaces>({ spaces: [], current: DEFAULT_TEAMSPACE });

/** The teamspaces the reader can open. */
export function TeamspacesProvider({
  value,
  children,
}: {
  value: MyTeamspaces;
  children: ReactNode;
}) {
  return <TeamspacesContext.Provider value={value}>{children}</TeamspacesContext.Provider>;
}
export const useTeamspaces = (): MyTeamspaces => useContext(TeamspacesContext);
