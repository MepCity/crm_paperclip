"use client";

import { NotFoundError } from "@crm/core/errors";
import { useRouter } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { NotFoundMessage } from "@/components/shell/not-found-message";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import {
  useChangeViewState,
  useListSettings,
  useModule,
  useUserNames,
  useUsers,
  useView,
} from "@/lib/api/client/hooks";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { useClientRecordService } from "@/lib/api/client/provider";
import { moduleListCustomPath, moduleViewCreatePath, moduleViewEditPath } from "@/lib/crm-paths";
import { CustomViewEditor, type CustomViewMode } from "./custom-view-editor";
import { ManageViews } from "./manage-views-page";
import { useViewPage, type ViewPageProps } from "./use-view-page";

/** Creates, changes or copies a view on a page of its own. */
export function CustomViewPage({
  mode,
  viewId = "",
  ...props
}: ViewPageProps & { mode: CustomViewMode; viewId?: string }) {
  const { orgSlug, module } = props;
  const router = useRouter();
  const { query, views, last, listHref, refresh } = useViewPage(props);
  const permissions = usePermissions();
  const service = useClientRecordService();
  // A ready-made view belongs to nobody, so its lock is the administrators' to set.
  const mayLock =
    !permissions || (permissions.profile.kind === "administrator" && permissions.tools.manageViews);
  const metadata = useModule(module);
  const users = useUsers();
  const stored = useView(module, viewId);
  // A new view starts from the columns of the view on screen (N8).
  const start = useView(module, viewId ? "" : (last?.id ?? ""));
  const { settings, change: changeSettings } = useListSettings(module, viewId);
  const ownColumns = viewId ? settings.columns : undefined;
  if (stored.error instanceof NotFoundError) return <NotFoundMessage />;
  if (stored.isError) throw stored.error;
  if (metadata.isError) throw metadata.error;
  if (query.isError) throw query.error;
  if (
    !metadata.data ||
    !query.data ||
    (viewId ? !stored.data : last && !start.data && !start.isError)
  )
    return null;
  if (
    mode === "edit" &&
    (stored.data?.systemDefined ? stored.data.readyLock?.binds : !stored.data?.editable)
  )
    return <AccessDenied />;
  const name = views.find((view) => view.id === viewId)?.name ?? stored.data?.name ?? "";
  // What the person chose for a ready-made view, whose definition is everybody's.
  const own = stored.data?.systemDefined && ownColumns ? { columns: ownColumns } : {};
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
      mayLock={mayLock}
      onReadyMade={async ({ columns, locked }) => {
        if (mayLock && locked !== Boolean(stored.data?.readyLock)) {
          await service.lockReadyView?.(module, viewId, locked);
          refresh(viewId);
        }
        if (columns.join() !== (ownColumns ?? stored.data?.columns)?.join())
          changeSettings.ofView({ columns });
        open(viewId);
      }}
      onSaved={(saved) => {
        // The new definition decides the columns again.
        if (mode === "edit" && ownColumns) changeSettings.ofView({ columns: null });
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
    (view.systemDefined ? !view.readyLock?.binds : mayManage && view.editable)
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
