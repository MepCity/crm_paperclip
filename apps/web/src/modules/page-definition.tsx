"use client";

import { type ComponentType, createContext, type ReactNode, useContext } from "react";
import { lateWindow } from "@/components/shell/late-window";
import type { ModuleScreenDefinition } from "./types";

const DefinitionContext = createContext<ModuleScreenDefinition | null>(null);

/** Gives the page inside the screens of one module. */
export const definitionProvider = (definition: ModuleScreenDefinition) =>
  function ModuleScreens({ children }: { children?: ReactNode }) {
    return <DefinitionContext.Provider value={definition}>{children}</DefinitionContext.Provider>;
  };

/** The screens of the module this page shows. */
export function usePageDefinition(): ModuleScreenDefinition {
  const definition = useContext(DefinitionContext);
  if (!definition) throw new Error("Unknown module screen.");
  return definition;
}

/**
 * For the code of a page that `next/dynamic` fetches, which keeps a failure and gives the whole
 * page up for it: a page whose code did not come offers to try again like a window that opens
 * late, and closing that goes back.
 */
export const orTryAgain = <Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): Promise<ComponentType<Props>> =>
  load().catch(() => lateWindow(load, () => window.history.back(), "page"));
