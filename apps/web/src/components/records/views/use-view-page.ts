"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { invalidateModuleLists, useViews } from "@/lib/api/client/hooks";
import { apiKeys } from "@/lib/api/client/query-keys";
import { moduleListCustomPath, moduleListDefaultPath } from "@/lib/crm-paths";
import { lastUsedViews } from "../list/view-tabs";

export interface ViewPageProps {
  orgSlug: string;
  module: string;
  /** The English plural in the names of ready-made views. */
  plural: string;
}

/** The views of the module under the names the person reads, and the list they came from. */
export function useViewPage({ orgSlug, module, plural }: ViewPageProps) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const queryClient = useQueryClient();
  const query = useViews(module);
  const shownPlural = adapter.getModulePlural(module, plural);
  const views = useMemo(
    () =>
      (query.data ?? [])
        .map((view) => ({ ...view, name: builtInViewLabel(view, plural, shownPlural, t) }))
        .sort((a, b) => a.name.localeCompare(b.name, adapter.language)),
    [query.data, plural, shownPlural, t, adapter.language],
  );
  // The address without a view shows the default one and does not count as using it.
  const last =
    lastUsedViews(views)[0] ??
    views.find((view) => view.userDefault) ??
    views.find((view) => view.isDefault);
  return {
    query,
    views,
    last,
    listHref: last
      ? moduleListCustomPath(orgSlug, module, last.id)
      : moduleListDefaultPath(orgSlug, module),
    refresh: (id?: string) => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.views(orgSlug, module) });
      if (id) void queryClient.invalidateQueries({ queryKey: apiKeys.view(orgSlug, module, id) });
      invalidateModuleLists(queryClient, orgSlug, module);
    },
  };
}
