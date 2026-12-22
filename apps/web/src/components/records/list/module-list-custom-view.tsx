"use client";

import type { FieldDefinition } from "@crm/core/records";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CustomViewDialog,
  type CustomViewMode,
} from "@/components/records/views/custom-view-dialog";
import { ManageViewsDialog } from "@/components/records/views/manage-views-dialog";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  invalidateModuleLists,
  useChangeViewState,
  useUserNames,
  useUsers,
  useView,
} from "@/lib/api/client/hooks";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { useClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import type { ModuleListScreenConfig } from "./module-list-screen";
import type { TabMenuActions } from "./view-tab-menu";

type Open =
  | { kind: "manage" }
  | { kind: "delete"; id: string }
  | { kind: "dialog"; mode: CustomViewMode; id: string };

export interface ViewActions {
  onNew?: () => void;
  onManage?: () => void;
  tabMenu: TabMenuActions;
}

/** Everything the view menu of a list does besides choosing a view. */
export function useViewActions({
  config,
  orgSlug,
  viewId,
  views,
  fields,
  manage,
  pinned,
  onPinnedChange,
  onOpen,
  onColumns,
  onSaved,
}: {
  config: ModuleListScreenConfig;
  orgSlug: string;
  viewId: string;
  /** With the names the user reads. */
  views: readonly ViewSummary[];
  fields: readonly FieldDefinition[] | undefined;
  /** The profile lets the user create views and change their own. */
  manage: boolean;
  /** Ids of the views that keep a tab. */
  pinned: readonly string[];
  onPinnedChange: (ids: readonly string[]) => void;
  onOpen: (id: string) => void;
  /** Of a ready-made view only the columns can be changed. */
  onColumns: () => void;
  onSaved: (viewId: string) => void;
}): { actions: ViewActions; dialogs: React.ReactNode } {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const router = useRouter();
  const service = useClientRecordService();
  const users = useUsers();
  const userNames = useUserNames();
  const changeState = useChangeViewState(config.module);
  const [open, setOpen] = useState<Open | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const target = open?.kind === "dialog" ? open.id : "";
  const targetView = useView(config.module, target);
  // A new view starts from the columns of the view on screen (N8).
  const shownView = useView(config.module, open?.kind === "dialog" && !open.id ? viewId : "");
  const current = views.find((view) => view.id === viewId);
  const deleting = open?.kind === "delete" ? views.find((view) => view.id === open.id) : undefined;

  const refresh = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: apiKeys.views(orgSlug, config.module) });
    void queryClient.invalidateQueries({ queryKey: apiKeys.view(orgSlug, config.module, id) });
    invalidateModuleLists(queryClient, orgSlug, config.module);
  };
  const remove = async (id: string) => {
    try {
      await service.deleteView?.(config.module, id);
    } catch {
      setDeleteError(t("common.customViews.errors.deleteFailed"));
      return;
    }
    setOpen(null);
    if (id === viewId) router.push(config.paths.defaultList(orgSlug, config.module));
    void queryClient.invalidateQueries({ queryKey: apiKeys.views(orgSlug, config.module) });
    // The page that is being left still shows the view; asking for it again would only fail.
    void queryClient.invalidateQueries({
      queryKey: apiKeys.view(orgSlug, config.module, id),
      refetchType: "none",
    });
  };
  const askDelete = (id: string) => {
    setDeleteError(null);
    setOpen({ kind: "delete", id });
  };
  const canSave = manage && service.createView !== undefined;
  const isPinned = pinned.includes(viewId);
  // Closing an unpinned tab leads to the first tab that stays, or to the module's own view.
  const next = isPinned
    ? undefined
    : (views.find((view) => pinned.includes(view.id)) ??
      views.find((view) => view.isDefault && view.id !== viewId));
  const own = canSave && current !== undefined && !current.systemDefined;
  const actions: ViewActions = {
    ...(canSave
      ? {
          onNew: () => setOpen({ kind: "dialog", mode: "create", id: "" }),
          onManage: () => setOpen({ kind: "manage" }),
        }
      : {}),
    tabMenu: {
      pinned: isPinned,
      onPin: () =>
        onPinnedChange(isPinned ? pinned.filter((id) => id !== viewId) : [...pinned, viewId]),
      ...(current?.systemDefined ? { onEdit: onColumns } : {}),
      ...(own ? { onClone: () => setOpen({ kind: "dialog", mode: "clone", id: viewId }) } : {}),
      ...(own && current.editable
        ? {
            onEdit: () => setOpen({ kind: "dialog", mode: "edit", id: viewId }),
            onDelete: () => askDelete(viewId),
          }
        : {}),
      ...(next ? { onClose: () => onOpen(next.id) } : {}),
    },
  };

  const ready =
    open?.kind === "dialog" &&
    fields &&
    (open.id ? targetView.data : shownView.data || shownView.isError || !viewId);
  // A view that disappeared meanwhile closes its dialog instead of waiting for ever.
  const failed = open?.kind === "dialog" && Boolean(open.id) && targetView.isError;
  useEffect(() => {
    if (failed) setOpen(null);
  }, [failed]);

  const dialogs = (
    <>
      {open?.kind === "manage" ? (
        <ManageViewsDialog
          views={views}
          userNames={userNames}
          onEdit={(id) => setOpen({ kind: "dialog", mode: "edit", id })}
          onClone={(id) => setOpen({ kind: "dialog", mode: "clone", id })}
          onDelete={askDelete}
          onState={changeState}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {ready ? (
        <CustomViewDialog
          key={`${open.mode}:${open.id}`}
          mode={open.mode}
          module={config.module}
          view={
            open.id && targetView.data
              ? {
                  ...targetView.data,
                  name: views.find((view) => view.id === open.id)?.name ?? targetView.data.name,
                }
              : undefined
          }
          fields={fields}
          {...(shownView.data ? { initialColumns: shownView.data.columns } : {})}
          users={(users.data ?? []).map((user) => ({ id: user.userId, name: user.name }))}
          onDelete={() => askDelete(open.id)}
          onClose={() => setOpen(null)}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved.id);
            refresh(saved.id);
            if (open.mode !== "edit") onOpen(saved.id);
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(next) => {
            if (!next) setOpen(null);
          }}
          title={t("common.customViews.deleteTitle")}
          message={t("common.customViews.deleteMessage", { name: deleting.name })}
          confirmLabel={t("common.customViews.deleteView")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          errorMessage={deleteError}
          onConfirm={() => remove(deleting.id)}
        />
      ) : null}
    </>
  );
  return { actions, dialogs };
}
