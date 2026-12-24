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
import { type TabMenuActions, ViewTabMenu } from "./view-tab-menu";

type StripView = Pick<ListView, "id" | "name"> & Partial<ListView>;

export interface ViewTabStripProps {
  viewName: string;
  /** Tells views with the same name apart; without it the name decides. */
  viewId?: string;
  views?: readonly StripView[];
  onViewChange?: (id: string) => void;
  /** Ids of the views that keep a tab of their own. */
  pinnedViews?: readonly string[];
  /** Ids of the views that were opened and not closed; their tabs follow the pinned ones. */
  openViews?: readonly string[];
  /** Ids of the views whose tabs were closed, the latest first. */
  closedViews?: readonly string[];
  /** Manage-views permission is off: the New/Manage entries are not rendered (ADR 0017 §8). */
  hideViewManagement?: boolean;
  onNew?: () => void;
  onManage?: () => void;
  /** Commands of the tab of a view; an entry without a handler is drawn muted. */
  tabMenu?: (viewId: string) => TabMenuActions;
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
  openViews,
  closedViews,
  hideViewManagement,
  onNew,
  onManage,
  tabMenu,
}: ViewTabStripProps) {
  const t = useUiTranslations();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const later = { laterModule: "M11" as const };
  const isCurrent = (view: StripView) => (viewId ? view.id === viewId : view.name === viewName);
  const kept = [...new Set([...(pinnedViews ?? []), ...(openViews ?? [])])].flatMap(
    (id) => views?.find((view) => view.id === id) ?? [],
  );
  const tabs = kept.some(isCurrent) ? kept : [...kept, { id: viewId ?? viewName, name: viewName }];
  const needle = foldCase(query.trim());
  const visible = (views ?? []).filter((view) => foldCase(view.name).includes(needle));
  const sections = [
    {
      id: "closed",
      heading: "records.chrome.recentlyClosed" as const,
      rows: (closedViews ?? []).flatMap((id) =>
        tabs.some((tab) => tab.id === id) ? [] : visible.filter((view) => view.id === id),
      ),
      always: false,
    },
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
      always: id === "public",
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
      {tabs.map((tab) => (
        <span key={tab.id} className="group/tab relative inline-flex">
          {isCurrent(tab) ? (
            <span
              className="inline-flex h-(--size-list-pill-height) min-w-(--size-list-pill-width) items-center justify-center rounded-md bg-(--color-surface-selected) px-2 text-sm font-bold text-text"
              data-view-pill
            >
              {viewName}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onViewChange?.(tab.id)}
              className="inline-flex h-(--size-list-pill-height) min-w-(--size-list-pill-width) items-center justify-center rounded-md px-2 text-sm font-normal text-text hover:bg-surface-hover cursor-pointer"
            >
              {tab.name}
            </button>
          )}
          {tabMenu ? <ViewTabMenu viewName={tab.name} {...tabMenu(tab.id)} /> : null}
        </span>
      ))}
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
              <TextField
                label={t("records.chrome.searchViews")}
                placeholder={t("records.chrome.search")}
                variant="filter-search"
                value={query}
                onChange={setQuery}
              />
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
            <MenuItem id="dropdown" {...later}>
              <span className="flex items-center gap-2">
                <Icons.eye aria-hidden className="h-4 w-4 shrink-0" />
                {t("records.chrome.showAsDropdown")}
              </span>
            </MenuItem>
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
          </Menu>
        </MenuTrigger>
      ) : null}
    </div>
  );
}
