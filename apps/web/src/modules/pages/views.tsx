"use client";

import type { MassTool } from "@/components/records/list/mass-tools";
import { MassToolsPage as MassTools } from "@/components/records/mass/mass-tools-page";
import { SplitViewPage } from "@/components/records/split/split-view-page";
import { CustomViewPage, ManageViewsPage } from "@/components/records/views/custom-view-page";
import { usePermissions } from "@/lib/access";
import { usePageDefinition } from "../page-definition";

function usePage(orgSlug: string) {
  const { apiName, list } = usePageDefinition();
  return { list, page: { orgSlug, module: apiName, plural: list.pluralLabel } };
}

export function ViewPage({
  orgSlug,
  mode,
  viewId,
}: {
  orgSlug: string;
  mode: "create" | "edit" | "clone";
  viewId?: string;
}) {
  return <CustomViewPage {...usePage(orgSlug).page} mode={mode} viewId={viewId} />;
}

export function ViewsPage({ orgSlug }: { orgSlug: string }) {
  const permissions = usePermissions();
  const { page } = usePage(orgSlug);
  return <ManageViewsPage {...page} mayManage={permissions?.tools.manageViews ?? true} />;
}

export function SplitPage({ orgSlug, splitId }: { orgSlug: string; splitId?: string }) {
  const { page, list } = usePage(orgSlug);
  return <SplitViewPage {...page} linkField={list.linkField} splitId={splitId} />;
}

export function MassToolsPage({ orgSlug, massTool }: { orgSlug: string; massTool: MassTool }) {
  const { page, list } = usePage(orgSlug);
  return (
    <MassTools
      key={massTool}
      {...page}
      type={massTool}
      singular={list.singularLabel}
      allView={list.pinnedViews?.[0]}
      linkField={list.linkField}
      linkFieldLabel={list.linkFieldLabel}
    />
  );
}
