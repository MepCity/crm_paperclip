"use client";

import {
  type CustomLookup,
  isMadeModule,
  type MadeModuleName,
  type MadeModuleSummary,
} from "@crm/core/records/made-modules";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { getModuleScreens, resolveModuleScreenByApiName } from "@/modules/registry";
import type { ModuleScreenDefinition } from "@/modules/types";

const NONE: readonly MadeModuleSummary[] = [];
const MadeModulesContext = createContext<readonly MadeModuleSummary[]>(NONE);
const NO_LOOKUPS: readonly CustomLookup[] = [];
const CustomLookupsContext = createContext<readonly CustomLookup[]>(NO_LOOKUPS);

/** The made modules of the open organization that the reader may see, in menu order. */
export function MadeModulesProvider({
  modules,
  lookups = NO_LOOKUPS,
  children,
}: {
  modules: readonly MadeModuleSummary[];
  lookups?: readonly CustomLookup[];
  children: ReactNode;
}) {
  return (
    <MadeModulesContext.Provider value={modules}>
      <CustomLookupsContext.Provider value={lookups}>{children}</CustomLookupsContext.Provider>
    </MadeModulesContext.Provider>
  );
}

/** The lookup fields the organization added, as far as the reader may see them. */
export const useCustomLookups = () => useContext(CustomLookupsContext);

/** Hidden ones included: what a hidden module holds can still be configured and read. */
export const useMadeModules = () => useContext(MadeModulesContext);

/** Whether a picker offers a module: not a hidden one, unless `used` already names it. */
export function useOffered(used: readonly (string | undefined)[] = []) {
  const made = useMadeModules();
  return (module: string) =>
    used.includes(module) || !made.some(({ apiName, hidden }) => hidden && apiName === module);
}

/** API names of the made modules a menu or picker offers: not hidden, and open to the reader. */
export function useShownMadeModules(): readonly MadeModuleName[] {
  const made = useMadeModules();
  const permissions = usePermissions();
  return useMemo(
    () =>
      made
        .filter(({ apiName, hidden }) => !hidden && moduleAllows(permissions, apiName, "view"))
        .map(({ apiName }) => apiName)
        .filter(isMadeModule),
    [made, permissions],
  );
}

/** A list of modules in code, followed by the organization's own. */
export function useWithMadeModules<Module extends string>(
  modules: readonly Module[],
): readonly (Module | MadeModuleName)[] {
  const made = useShownMadeModules();
  return useMemo(() => [...modules, ...made], [modules, made]);
}

/** The screens of every module the organization has: the built-in ones, then its own. */
export function useModuleScreens(): readonly ModuleScreenDefinition[] {
  const made = useShownMadeModules();
  return useMemo(
    () => [
      ...getModuleScreens(),
      ...made.flatMap((apiName) => resolveModuleScreenByApiName(apiName) ?? []),
    ],
    [made],
  );
}
