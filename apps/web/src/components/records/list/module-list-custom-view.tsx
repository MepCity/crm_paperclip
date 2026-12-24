"use client";

import type { ViewTab } from "@crm/core/records";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { useClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import {
  moduleViewClonePath,
  moduleViewCreatePath,
  moduleViewEditPath,
  moduleViewsManagePath,
} from "@/lib/crm-paths";
import type { ModuleListScreenConfig } from "./module-list-screen";
import type { TabMenuActions } from "./view-tab-menu";
import type { ViewTabs } from "./view-tabs";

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
  manage,
  tabs,
  onTab,
  editable,
  onOpen,
}: {
  config: ModuleListScreenConfig;
  orgSlug: string;
  viewId: string;
  /** With the names the user reads. */
  views: readonly ViewSummary[];
  /** The profile lets the user create views and change their own. */
  manage: boolean;
  /** Ids of the views with a tab: those that keep one, and those opened and not closed. */
  tabs: ViewTabs;
  onTab: (id: string, tab: ViewTab) => void;
  /** False while a board, chart or other picture of the view is shown. */
  editable: boolean;
  onOpen: (id: string) => void;
}): { actions: ViewActions; dialog: React.ReactNode } {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const router = useRouter();
  const service = useClientRecordService();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleting = views.find((view) => view.id === deletingId);
  const remove = async (id: string) => {
    try {
      await service.deleteView?.(config.module, id);
    } catch {
      setDeleteError(t("common.customViews.errors.deleteFailed"));
      return;
    }
    setDeletingId(null);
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
    setDeletingId(id);
  };
  const canSave = manage && service.createView !== undefined;
  const tabMenu = (id: string): TabMenuActions => {
    const { pinned, open: opened } = tabs;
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
      onPin: () => onTab(id, isPinned ? "open" : "pinned"),
      ...(view?.systemDefined && !view.readyLock?.binds
        ? { onEdit: () => router.push(moduleViewEditPath(orgSlug, config.module, id)) }
        : {}),
      ...(own
        ? { onClone: () => router.push(moduleViewClonePath(orgSlug, config.module, id)) }
        : {}),
      ...(own && view.editable
        ? {
            onEdit: () => router.push(moduleViewEditPath(orgSlug, config.module, id)),
            onDelete: () => askDelete(id),
          }
        : {}),
      ...(!isPinned && (id !== viewId || next)
        ? {
            onClose: () => {
              onTab(id, "closed");
              if (id === viewId && next) onOpen(next);
            },
          }
        : {}),
    };
  };
  const actions: ViewActions = {
    ...(canSave
      ? {
          onNew: () => router.push(moduleViewCreatePath(orgSlug, config.module)),
          onManage: () => router.push(moduleViewsManagePath(orgSlug, config.module)),
        }
      : {}),
    tabMenu,
  };

  const dialog = deleting ? (
    <ConfirmDialog
      isOpen
      onOpenChange={(next) => {
        if (!next) setDeletingId(null);
      }}
      title={t("common.customViews.deleteTitle")}
      message={t("common.customViews.deleteMessage", { name: deleting.name })}
      confirmLabel={t("common.customViews.deleteView")}
      cancelLabel={t("common.actions.cancel")}
      tone="danger"
      errorMessage={deleteError}
      onConfirm={() => remove(deleting.id)}
    />
  ) : null;
  return { actions, dialog };
}
