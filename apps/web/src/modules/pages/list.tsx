"use client";

import type { ComponentProps } from "react";
import { ModuleListClient } from "../module-list-client";
import { usePageDefinition } from "../page-definition";

export function ListPage(props: Omit<ComponentProps<typeof ModuleListClient>, "definition">) {
  return <ModuleListClient {...props} definition={usePageDefinition()} />;
}
