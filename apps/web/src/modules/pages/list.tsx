"use client";

import { type ComponentProps, useSyncExternalStore } from "react";
import { ModuleListClient } from "../module-list-client";
import { usePageDefinition } from "../page-definition";
import { ListWait } from "../routes/list-wait";

const subscribe = () => () => {};
const browser = () => true;
const server = () => false;

export function ListPage(props: Omit<ComponentProps<typeof ModuleListClient>, "definition">) {
  const definition = usePageDefinition();
  // The document carries the list data. Mount the interactive table only in the
  // browser so there is no streamed table to retain beside a hydration fallback.
  return useSyncExternalStore(subscribe, browser, server) ? (
    <ModuleListClient {...props} definition={definition} />
  ) : (
    <ListWait />
  );
}
