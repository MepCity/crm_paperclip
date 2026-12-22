"use client";
import type { ListView, ViewCategory } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ViewActions } from "./module-list-custom-view";

type StripView = Pick<ListView, "id" | "name"> & Partial<ListView>;

export interface ViewTabStripProps extends ViewActions {
  viewName: string;
  /** Tells views with the same name apart; without it the name decides. */
  viewId?: string;
  views?: readonly StripView[];
  onViewChange?: (id: string) => void;
  pinnedViews?: readonly string[];
  /** Draws a Search box above the views that filters the rows by name. */
  searchable?: boolean;
  hideEmptyCreatedGroup?: boolean;
  /** Manage-views permission is off: the New/Manage entries are not rendered (ADR 0017 §8). */
  hideViewManagement?: boolean;
}

const GROUPS = [
  { id: "created", category: "created_by_me", heading: "records.chrome.createdByMe" },
  { id: "shared", category: "shared_with_me", heading: "records.chrome.sharedWithMe" },
  { id: "public", category: "public_views", heading: "records.chrome.publicViews" },
  { id: "others", category: "other_users_views", heading: "records.chrome.otherUsersViews" },
] as const satisfies readonly { id: string; category: ViewCategory; heading: MessageKey }[];

const categoryOf = (view: StripView): ViewCategory => view.category ?? "public_views";

export function ViewTabStrip({
  viewName,
  viewId,
  views,
  onViewChange,
  pinnedViews,
  searchable,
  hideEmptyCreatedGroup,
  hideViewManagement,
  onNew,
  onManage,
  onEdit,
  onDelete,
  onClone,
  onState,
}: ViewTabStripProps) {
  const t = useUiTranslations();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const later = { laterModule: "M11" as const };
  const isCurrent = (view: StripView) => (viewId ? view.id === viewId : view.name === viewName);
  const current = views?.find(isCurrent);
  const needle = foldCase(query.trim());
  const visible = (views ?? []).filter((view) => foldCase(view.name).includes(needle));
  const sections = [
    {
      id: "favorites",
      heading: "records.chrome.favoriteViews" as const,
      rows: visible.filter((view) => view.favorite),
      always: false,
    },
    ...GROUPS.map(({ id, category, heading }) => ({
      id,
      heading,
      rows: visible.filter((view) => categoryOf(view) === category),
      always: id === "public" || (id === "created" && !hideEmptyCreatedGroup),
    })),
  ].filter((section) => section.always || section.rows.length > 0);
  const toggle = (id: string) => {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    setClosed(next);
  };
  return (
    <div
      className="flex h-(--size-list-tab-height) items-center gap-3 border-b border-(--color-panel-border)"
      data-view-tab-strip
    >
      {pinnedViews && pinnedViews.length > 0 ? (
        <>
          {pinnedViews.map((tabName) => {
            const isActive = tabName === viewName;
            if (isActive) {
              return (
                <span
                  key={tabName}
                  className="inline-flex h-(--size-list-pill-height) min-w-(--size-list-pill-width) items-center justify-center rounded-md bg-(--color-surface-selected) px-2 text-sm font-bold text-text"
                  data-view-pill
                >
                  {tabName}
                </span>
              );
            }
            const target = views?.find((v) => v.name === tabName);
            return (
              <button
                key={tabName}
                type="button"
                onClick={() => {
                  if (target) onViewChange?.(target.id);
                }}
                className="inline-flex h-(--size-list-pill-height) min-w-(--size-list-pill-width) items-center justify-center rounded-md px-2 text-sm font-normal text-text hover:bg-surface-hover cursor-pointer"
              >
                {tabName}
              </button>
            );
          })}
          {!pinnedViews.includes(viewName) ? (
            <span
              key={viewName}
              className="inline-flex h-(--size-list-pill-height) min-w-(--size-list-pill-width) items-center justify-center rounded-md bg-(--color-surface-selected) px-2 text-sm font-bold text-text"
              data-view-pill
            >
              {viewName}
            </span>
          ) : null}
        </>
      ) : (
        <span
          className="inline-flex h-(--size-list-pill-height) min-w-(--size-list-pill-width) items-center justify-center rounded-md bg-(--color-surface-selected) px-2 text-sm font-bold text-text"
          data-view-pill
        >
          {viewName}
        </span>
      )}
      {views ? (
        <MenuTrigger>
          <Button variant="ghost" size="listIcon" aria-label={t("records.chrome.customViews")}>
            <Icons.ellipsis aria-hidden className="h-4 w-4" />
          </Button>
          <Menu
            aria-label={t("records.chrome.customViews")}
            placement="bottom start"
            appearance="measured"
            tall
            widthPx={320}
            header={
              searchable ? (
                <TextField
                  label={t("records.chrome.searchViews")}
                  placeholder={t("records.chrome.search")}
                  variant="filter-search"
                  value={query}
                  onChange={setQuery}
                />
              ) : undefined
            }
          >
            {sections.flatMap((section) => [
              <MenuItem
                key={section.id}
                id={section.id}
                shouldCloseOnSelect={false}
                onAction={() => toggle(section.id)}
              >
                <Icons.chevronDown aria-hidden className="h-4 w-4" />
                {t(section.heading)}
              </MenuItem>,
              ...(closed.has(section.id)
                ? []
                : section.rows.map((view) => (
                    <MenuItem
                      key={`${section.id}:${view.id}`}
                      id={`${section.id}:${view.id}`}
                      onAction={() => onViewChange?.(view.id)}
                    >
                      {isCurrent(view) ? <Icons.check aria-hidden className="h-4 w-4" /> : null}
                      {view.name}
                    </MenuItem>
                  ))),
            ])}
            <MenuDivider />
            <MenuItem id="dropdown">{t("records.chrome.showAsDropdown")}</MenuItem>
            {hideViewManagement ? null : <MenuDivider />}
            {hideViewManagement ? null : (
              <MenuItem id="new" {...(onNew ? { onAction: onNew } : later)}>
                {t("records.chrome.newView")}
              </MenuItem>
            )}
            {hideViewManagement ? null : (
              <MenuItem id="manage" {...(onManage ? { onAction: onManage } : later)}>
                {t("records.chrome.manageViews")}
              </MenuItem>
            )}
            {onEdit ? (
              <MenuItem id="edit" onAction={onEdit}>
                {t("common.customViews.editCurrentView")}
              </MenuItem>
            ) : null}
            {onClone ? (
              <MenuItem id="clone" onAction={onClone}>
                {t("common.customViews.cloneCurrentView")}
              </MenuItem>
            ) : null}
            {onDelete ? (
              <MenuItem id="delete" onAction={onDelete}>
                {t("common.customViews.deleteCurrentView")}
              </MenuItem>
            ) : null}
            {onState && current ? <MenuDivider /> : null}
            {onState && current ? (
              <MenuItem id="favorite" onAction={() => onState({ favorite: !current.favorite })}>
                {t(
                  current.favorite
                    ? "common.customViews.removeFavorite"
                    : "common.customViews.addFavorite",
                )}
              </MenuItem>
            ) : null}
            {onState && current ? (
              <MenuItem id="default" onAction={() => onState({ isDefault: !current.userDefault })}>
                {t(
                  current.userDefault
                    ? "common.customViews.unsetDefault"
                    : "common.customViews.setDefault",
                )}
              </MenuItem>
            ) : null}
          </Menu>
        </MenuTrigger>
      ) : null}
    </div>
  );
}
