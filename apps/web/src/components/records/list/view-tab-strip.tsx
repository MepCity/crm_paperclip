"use client";
import type { ListView } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { useState } from "react";
import { BesidePageTitle } from "@/components/shell/page-title";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { VIEW_GROUPS, viewCategoryOf } from "./view-groups";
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
  /** The views stand in one list beside the title of the page instead of in tabs. */
  asDropdown?: boolean;
  /** Changes between the two; the row is muted where the choice cannot be kept. */
  onAsDropdown?: (asDropdown: boolean) => void;
  /** Commands of the tab of a view; an entry without a handler is drawn muted. */
  tabMenu?: (viewId: string) => TabMenuActions;
}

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
  asDropdown = false,
  onAsDropdown,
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
      // Only tabs are closed.
      rows: (asDropdown ? [] : (closedViews ?? [])).flatMap((id) =>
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
    ...VIEW_GROUPS.map(({ id, category, heading }) => ({
      id,
      heading,
      rows: visible.filter((view) => viewCategoryOf(view) === category),
      always: id === "public",
    })),
  ].filter((section) => section.always || section.rows.length > 0);
  const toggle = (id: string) => {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    setClosed(next);
  };
  const menu = views ? (
    <MenuTrigger>
      {asDropdown ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${t("records.chrome.customViews")}: ${viewName}`}
          data-view-dropdown
        >
          <span className="truncate font-semibold">{viewName}</span>
          <Icons.chevronDown aria-hidden className="h-4 w-4 shrink-0" />
        </Button>
      ) : (
        <Button variant="ghost" size="listIcon" aria-label={t("records.chrome.customViews")}>
          <Icons.ellipsis aria-hidden className="h-4 w-4" />
        </Button>
      )}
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
            <span className="flex items-center gap-2">
              <Icons.chevronDown aria-hidden className="h-4 w-4 shrink-0" />
              {t(section.heading)}
            </span>
          </MenuItem>,
          ...(closed.has(section.id)
            ? []
            : section.rows.map((view) => (
                <MenuItem
                  key={`${section.id}:${view.id}`}
                  id={`${section.id}:${view.id}`}
                  onAction={() => onViewChange?.(view.id)}
                >
                  <span className="flex items-center gap-2">
                    {isCurrent(view) ? (
                      <Icons.check aria-hidden className="h-4 w-4 shrink-0" />
                    ) : null}
                    {view.name}
                  </span>
                </MenuItem>
              ))),
        ])}
        <MenuDivider />
        <MenuItem
          id="dropdown"
          {...(onAsDropdown ? { onAction: () => onAsDropdown(!asDropdown) } : later)}
        >
          <span className="flex items-center gap-2">
            <Icons.eye aria-hidden className="h-4 w-4 shrink-0" />
            {t(asDropdown ? "records.chrome.showAsTabs" : "records.chrome.showAsDropdown")}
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
  ) : null;
  if (asDropdown)
    return (
      <BesidePageTitle>
        {menu}
        {tabMenu && viewId ? <ViewTabMenu viewName={viewName} {...tabMenu(viewId)} inline /> : null}
      </BesidePageTitle>
    );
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
      {menu}
    </div>
  );
}
