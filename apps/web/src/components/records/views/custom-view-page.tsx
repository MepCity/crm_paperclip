"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { AccessDenied } from "@/components/shell/access-denied";
import { NotFoundMessage } from "@/components/shell/not-found-message";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import {
  invalidateModuleLists,
  useChangeViewState,
  useModule,
  useUserNames,
  useUsers,
  useView,
  useViews,
} from "@/lib/api/client/hooks";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { useClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import {
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleViewCreatePath,
  moduleViewEditPath,
} from "@/lib/crm-paths";
import { usePreference } from "@/lib/preferences";
import { lastUsedViews } from "../list/view-tabs";
import { CustomViewEditor, type CustomViewMode } from "./custom-view-editor";
import { ManageViews } from "./manage-views-page";

interface ViewPageProps {
  orgSlug: string;
  module: string;
  /** The English plural in the names of ready-made views. */
  plural: string;
}

/** The views of the module under the names the person reads, and the list they came from. */
function useViewPage({ orgSlug, module, plural }: ViewPageProps) {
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
  const last = lastUsedViews(views)[0];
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

/** Creates, changes or copies a view on a page of its own. */
export function CustomViewPage({
  mode,
  viewId = "",
  ...props
}: ViewPageProps & { mode: CustomViewMode; viewId?: string }) {
  const { orgSlug, module } = props;
  const router = useRouter();
  const { query, views, last, listHref, refresh } = useViewPage(props);
  const metadata = useModule(module);
  const users = useUsers();
  const stored = useView(module, viewId);
  // A new view starts from the columns of the view on screen (N8).
  const start = useView(module, viewId ? "" : (last?.id ?? ""));
  const [ownColumns, setOwnColumns] = usePreference(`list.columns.${viewId}`, "");
  if (stored.isError) return <NotFoundMessage />;
  if (metadata.isError) throw metadata.error;
  if (
    !metadata.data ||
    !query.data ||
    (viewId ? !stored.data : last && !start.data && !start.isError)
  )
    return null;
  if (mode === "edit" && !stored.data?.systemDefined && !stored.data?.editable)
    return <AccessDenied />;
  const name = views.find((view) => view.id === viewId)?.name ?? stored.data?.name ?? "";
  // What the person chose for a ready-made view, whose definition is everybody's.
  const own = stored.data?.systemDefined && ownColumns ? { columns: ownColumns.split(",") } : {};
  const open = (id: string) => router.push(moduleListCustomPath(orgSlug, module, id));
  return (
    <CustomViewEditor
      key={`${mode}:${viewId}`}
      mode={mode}
      module={module}
      view={stored.data ? { ...stored.data, name, ...own } : undefined}
      fields={metadata.data.fields}
      {...(start.data ? { initialColumns: start.data.columns } : {})}
      users={(users.data ?? []).map((user) => ({ id: user.userId, name: user.name }))}
      onClose={() => router.push(listHref)}
      onColumns={(columns) => {
        setOwnColumns(columns.join(","));
        open(viewId);
      }}
      onSaved={(saved) => {
        // The new definition decides the columns again.
        if (mode === "edit") setOwnColumns("");
        refresh(saved.id);
        open(saved.id);
      }}
    />
  );
}

/** Lists the views of a module on a page of its own. */
export function ManageViewsPage({ mayManage, ...props }: ViewPageProps & { mayManage: boolean }) {
  const { orgSlug, module } = props;
  const t = useUiTranslations();
  const router = useRouter();
  const service = useClientRecordService();
  const userNames = useUserNames();
  const changeState = useChangeViewState(module);
  const { query, views, listHref, refresh } = useViewPage(props);
  if (query.isError) throw query.error;
  if (!query.data) return null;
  const editHref = (view: ViewSummary) =>
    view.systemDefined || (mayManage && view.editable)
      ? moduleViewEditPath(orgSlug, module, view.id)
      : undefined;
  return (
    <ManageViews
      views={views}
      userNames={userNames}
      editHref={editHref}
      onCreate={mayManage ? () => router.push(moduleViewCreatePath(orgSlug, module)) : undefined}
      onState={changeState}
      onClose={() => router.push(listHref)}
      onDelete={async (ids) => {
        try {
          for (const id of ids) await service.deleteView?.(module, id);
          return null;
        } catch {
          return t("common.customViews.errors.deleteFailed");
        } finally {
          refresh();
        }
      }}
    />
  );
}
