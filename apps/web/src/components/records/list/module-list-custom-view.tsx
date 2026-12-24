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

export interface ViewTabs {
  pinned: readonly string[];
  open: readonly string[];
  /** Closed ones, the latest first. */
  closed: readonly string[];
}

const MAX_CLOSED = 5;

export interface ViewActions {
  onNew?: () => void;
  onManage?: () => void;
  tabMenu: (viewId: string) => TabMenuActions;
}

/** Everything the view menu of a list does besides choosing a view. */
export function useViewActions({
  config,
  orgSlug,
  viewId,
  views,
  fields,
  manage,
  tabs,
  onTabsChange,
  editable,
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
  /** Ids of the views with a tab: those that keep one, and those opened and not closed. */
  tabs: ViewTabs;
  /** Gets the tabs as they are stored, which another browser tab may have changed. */
  onTabsChange: (change: (tabs: ViewTabs) => ViewTabs) => void;
  /** False while a board, chart or other picture of the view is shown. */
  editable: boolean;
  onOpen: (id: string) => void;
  /** Of a ready-made view only the columns can be changed. */
  onColumns: (id: string) => void;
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
  const tabMenu = (id: string): TabMenuActions => {
    const { pinned, open: opened } = tabs;
    const without = (ids: readonly string[]) => ids.filter((item) => item !== id);
    const view = views.find((item) => item.id === id);
    const isPinned = pinned.includes(id);
    const own = canSave && view !== undefined && !view.systemDefined;
    // Closing the tab on screen leads to the one before it, else to the module's own view.
    const shown = [...new Set([...pinned, ...opened, id])].filter((item) =>
      views.some((known) => known.id === item),
    );
    const next =
      shown[shown.indexOf(id) - 1] ??
      shown[1] ??
      views.find((item) => item.isDefault && item.id !== id)?.id;
    return {
      pinned: isPinned,
      hideEdit: !editable,
      onPin: () =>
        onTabsChange((now) => ({
          ...now,
          pinned: isPinned ? without(now.pinned) : [...without(now.pinned), id],
          open: isPinned ? [...without(now.open), id] : without(now.open),
        })),
      ...(view?.systemDefined ? { onEdit: () => onColumns(id) } : {}),
      ...(own ? { onClone: () => setOpen({ kind: "dialog", mode: "clone", id }) } : {}),
      ...(own && view.editable
        ? {
            onEdit: () => setOpen({ kind: "dialog", mode: "edit", id }),
            onDelete: () => askDelete(id),
          }
        : {}),
      ...(!isPinned && (id !== viewId || next)
        ? {
            onClose: () => {
              onTabsChange((now) => ({
                ...now,
                open: without(now.open),
                closed: [id, ...without(now.closed)].slice(0, MAX_CLOSED),
              }));
              if (id === viewId && next) onOpen(next);
            },
          }
        : {}),
    };
  };
  const actions: ViewActions = {
    ...(canSave
      ? {
          onNew: () => setOpen({ kind: "dialog", mode: "create", id: "" }),
          onManage: () => setOpen({ kind: "manage" }),
        }
      : {}),
    tabMenu,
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
