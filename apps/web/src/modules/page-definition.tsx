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

/** A page whose code comes on its own; with `ahead` only the code is fetched, nothing is drawn. */
export type LatePage<Props extends object> = ComponentType<
  (Props & { ahead?: undefined }) | { ahead: true }
>;

/**
 * For the code of a page that `next/dynamic` fetches, which keeps a failure and gives the whole
 * page up for it: a page whose code did not come offers to try again like a window that opens
 * late, and closing that goes back.
 */
export function orTryAgain<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): Promise<LatePage<Props>> {
  const late = (Page: ComponentType<Props>): LatePage<Props> =>
    function LatePage(props) {
      return props.ahead ? null : <Page {...(props as Props)} />;
    };
  return load().then(late, () => late(lateWindow(load, () => window.history.back(), "page")));
}
