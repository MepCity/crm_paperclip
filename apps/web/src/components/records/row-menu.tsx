"use client";

import type { RecordData } from "@crm/core/records";
import { createContext, useContext } from "react";
import type { MenuAction } from "@/components/ui/menu";

/** What the menu of a list row offers after Edit; without a provider the menu has its own rows. */
const RowMenuContext = createContext<((record: RecordData) => readonly MenuAction[]) | null>(null);

export const RowMenuProvider = RowMenuContext.Provider;
export const useRowMenu = () => useContext(RowMenuContext);
