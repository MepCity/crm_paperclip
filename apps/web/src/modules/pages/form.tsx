"use client";

import type { ComponentProps } from "react";
import { ModuleFormClient } from "../module-form-client";
import { usePageDefinition } from "../page-definition";

/** Create, edit and clone. */
export function FormPage(props: Omit<ComponentProps<typeof ModuleFormClient>, "definition">) {
  return <ModuleFormClient {...props} definition={usePageDefinition()} />;
}
