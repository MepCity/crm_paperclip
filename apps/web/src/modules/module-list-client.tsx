"use client";

import type { WorkCalendar } from "@crm/core";
import { useMemo } from "react";
import { readTagCatalogueAction } from "@/app/crm/[orgSlug]/tags/actions";
import { ListSkeleton } from "@/components/records/list/list-skeleton";
import { ModuleListScreen } from "@/components/records/list/module-list-screen";
import { useModule, useUsers, useViews } from "@/lib/api/client/hooks";
import {
  moduleCreatePath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { homeCurrencyCode } from "@/lib/records/record-format";
import { type TagCatalogClient, TagCatalogProvider } from "@/lib/records/tags";
import { withSystemRows } from "./system-filter-rows";
import type { ModuleScreenDefinition } from "./types";

export function ModuleListClient({
  orgSlug,
  viewId,
  definition,
  currentUserId,
  workCalendar,
  begin,
  hasDrafts,
}: {
  orgSlug: string;
  viewId?: string;
  definition: ModuleScreenDefinition;
  currentUserId?: string;
  workCalendar?: WorkCalendar;
  begin?: boolean;
  hasDrafts?: boolean;
}) {
  const tagClient = useMemo<TagCatalogClient>(
    () => ({
      async listTags(module) {
        const result = await readTagCatalogueAction(orgSlug, module);
        if (result.status === "error") throw new Error(result.message);
        return [...result.tags];
      },
    }),
    [orgSlug],
  );
  const listConfig = definition.list;
  const module = useModule(definition.apiName);
  // The list asks for its views once it is drawn; asked here they come with the fields, not after.
  useViews(definition.apiName);
  const users = useUsers();
  const orgFormat = useFormat();
  const config = useMemo(() => {
    const fields = module.data?.fields;
    if (!fields?.length || users.data === undefined) return listConfig;
    return {
      ...listConfig,
      module: definition.apiName,
      inlineEditable: definition.detail.inlineEditable,
      paths: {
        defaultList: (slug: string) => moduleListDefaultPath(slug, definition.tab),
        customList: (slug: string, _module: string, viewId: string) =>
          moduleListCustomPath(slug, definition.tab, viewId),
        record: (slug: string, _module: string, id: string) =>
          moduleRecordPath(slug, definition.tab, id),
        create: (slug: string) => moduleCreatePath(slug, definition.tab),
      },
      filterGroups: withSystemRows(
        definition.apiName,
        definition.buildFilterGroups({
          fields,
          users: users.data,
          linkField: listConfig.linkField,
          currencyCode: homeCurrencyCode(orgFormat),
        }),
      ),
    };
  }, [module.data?.fields, users.data, definition, listConfig, orgFormat]);

  if (module.isError) throw module.error;
  if (users.isError) throw users.error;
  if (
    module.isLoading ||
    users.isLoading ||
    !module.data?.fields.length ||
    users.data === undefined
  ) {
    return <ListSkeleton />;
  }

  return (
    <TagCatalogProvider client={tagClient}>
      <ModuleListScreen
        orgSlug={orgSlug}
        config={config}
        viewId={viewId}
        currentUserId={currentUserId}
        workCalendar={workCalendar}
        begin={begin}
        hasDrafts={hasDrafts}
      />
    </TagCatalogProvider>
  );
}
