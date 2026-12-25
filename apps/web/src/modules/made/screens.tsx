"use client";

import type { MadeModuleName } from "@crm/core/records/made-modules";
import type { ReactNode } from "react";
import { definitionProvider } from "../page-definition";
import { madeScreenDefinition } from "./definition";

const providers = new Map<MadeModuleName, ReturnType<typeof definitionProvider>>();

/** The screens of a module an administrator made, for the page inside. */
export function MadeScreens({
  module,
  children,
}: {
  module: MadeModuleName;
  children?: ReactNode;
}) {
  const Screens = providers.get(module) ?? definitionProvider(madeScreenDefinition(module));
  providers.set(module, Screens);
  return <Screens>{children}</Screens>;
}
