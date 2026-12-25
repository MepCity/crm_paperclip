"use client";

import type { ReactNode } from "react";
import { AccessDenied } from "@/components/shell/access-denied";
import { usePermissions } from "@/lib/access";
import { ConvertedLeadGate } from "./leads/converted-lead-gate";

export type ModuleRouteKind =
  | "list"
  | "begin"
  | "detail"
  | "create"
  | "edit"
  | "clone"
  | "merge"
  | "convert"
  | "deduplicate"
  | "view-create"
  | "view-edit"
  | "view-clone"
  | "views-manage"
  | "mass-tools"
  | "split-create"
  | "split-edit"
  | "tags"
  | "drafts"
  | "submissions"
  | "print"
  | "print-list";

const routePermission: Record<
  ModuleRouteKind,
  "view" | "create" | "edit" | "convert" | "merge" | "print"
> = {
  list: "view",
  begin: "view",
  detail: "view",
  create: "create",
  clone: "create",
  edit: "edit",
  convert: "convert",
  merge: "merge",
  deduplicate: "merge",
  "view-create": "view",
  "view-edit": "view",
  "view-clone": "view",
  "views-manage": "view",
  "mass-tools": "view",
  "split-create": "view",
  "split-edit": "view",
  tags: "view",
  drafts: "create",
  submissions: "view",
  print: "print",
  "print-list": "print",
};

/** Pages for whose use the profile needs the right to manage views. */
const makesViews: ReadonlySet<ModuleRouteKind> = new Set([
  "view-create",
  "view-clone",
  "split-create",
  "split-edit",
]);

/** What stands before every page of a module: the rights it needs, and where a lead went. */
export function ModuleRouteClient({
  module,
  kind,
  orgSlug,
  recordId,
  children,
}: {
  module: string;
  kind: ModuleRouteKind;
  orgSlug: string;
  recordId?: string;
  children: ReactNode;
}) {
  const screen = (
    <Permitted module={module} kind={kind}>
      {children}
    </Permitted>
  );
  return module === "Leads" && recordId && ["detail", "edit", "clone"].includes(kind) ? (
    <ConvertedLeadGate orgSlug={orgSlug} leadId={recordId}>
      {screen}
    </ConvertedLeadGate>
  ) : (
    screen
  );
}

function Permitted({
  module,
  kind,
  children,
}: {
  module: string;
  kind: ModuleRouteKind;
  children: ReactNode;
}) {
  const permissions = usePermissions();
  const flags = permissions?.modules[module];
  if (
    permissions &&
    flags &&
    (!flags.view ||
      !flags[routePermission[kind]] ||
      (kind === "tags" && !permissions.tools.tags) ||
      (makesViews.has(kind) && !permissions.tools.manageViews))
  )
    return <AccessDenied />;
  return children;
}
