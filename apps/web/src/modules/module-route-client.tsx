"use client";

import type { DehydratedState } from "@tanstack/react-query";
import { type ReactNode, Suspense, use } from "react";
import { ListSkeleton } from "@/components/records/list/list-skeleton";
import { AccessDenied } from "@/components/shell/access-denied";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { PageHydration } from "@/lib/api/client/page-hydration";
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

type Hydration = {
  state: DehydratedState | Promise<DehydratedState | undefined>;
  renderedAt: number;
};

function WithPageData({ hydration, children }: { hydration: Hydration; children: ReactNode }) {
  const state = "then" in hydration.state ? use(hydration.state) : hydration.state;
  return state?.queries.length ? (
    <PageHydration state={state} renderedAt={hydration.renderedAt}>
      {children}
    </PageHydration>
  ) : (
    children
  );
}

/** What stands before every page of a module: the rights it needs, and where a lead went. */
export function ModuleRouteClient({
  module,
  kind,
  orgSlug,
  recordId,
  hydration,
  children,
}: {
  module: string;
  kind: ModuleRouteKind;
  orgSlug: string;
  recordId?: string;
  hydration?: Hydration;
  children: ReactNode;
}) {
  const screen = (
    <Permitted module={module} kind={kind}>
      {children}
    </Permitted>
  );
  const checked =
    module === "Leads" && recordId && ["detail", "edit", "clone"].includes(kind) ? (
      <ConvertedLeadGate orgSlug={orgSlug} leadId={recordId}>
        {screen}
      </ConvertedLeadGate>
    ) : (
      screen
    );
  if (kind !== "detail" && !hydration) return checked;
  return (
    <Suspense
      fallback={
        kind === "list" ? (
          <ListSkeleton />
        ) : (
          <div className="flex h-full min-h-0 flex-col" aria-hidden="true" />
        )
      }
    >
      {hydration ? <WithPageData hydration={hydration}>{checked}</WithPageData> : checked}
    </Suspense>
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
  if (
    permissions &&
    (!moduleAllows(permissions, module, "view") ||
      !moduleAllows(permissions, module, routePermission[kind]) ||
      (kind === "tags" && !permissions.tools.tags) ||
      (makesViews.has(kind) && !permissions.tools.manageViews))
  )
    return <AccessDenied />;
  return children;
}
