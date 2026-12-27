"use client";
import type { ListView } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { useState } from "react";
import { BesidePageTitle } from "@/components/shell/page-title";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuSection, MenuTrigger } from "@/components/ui/menu";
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
  /** Called when the views list menu opens. */
  onMenuOpen?: () => void;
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
  onMenuOpen,
}: ViewTabStripProps) {
  const t = useUiTranslations();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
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
    <MenuTrigger
      isOpen={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (open) onMenuOpen?.();
      }}
    >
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
        width="views"
        autoFocus={false}
        header={
          <TextField
            label={t("records.chrome.searchViews")}
            placeholder={t("records.chrome.search")}
            variant="filter-search"
            size="fill"
            autoFocus
            value={query}
            onChange={setQuery}
          />
        }
      >
        <MenuSection className="min-h-0 flex-1 overflow-y-auto p-(--size-menu-inset)">
          {sections.flatMap((section) => [
            <MenuItem
              key={section.id}
              id={section.id}
              appearance="measured"
              aria-expanded={!closed.has(section.id)}
              shouldCloseOnSelect={false}
              onAction={() => toggle(section.id)}
              className="min-h-(--size-list-menu-row-height)! text-[length:var(--text-views-group-heading)]! font-semibold! text-text-strong!"
            >
              <span className="flex min-w-0 w-full items-center gap-2">
                {closed.has(section.id) ? (
                  <Icons.filterChevronRight
                    aria-hidden
                    className="h-(--size-list-filter-chevron-width) w-(--size-list-filter-chevron-height) shrink-0 text-text-strong"
                  />
                ) : (
                  <Icons.filterChevronDown
                    aria-hidden
                    className="h-(--size-list-filter-chevron-height) w-(--size-list-filter-chevron-width) shrink-0 text-text-strong"
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{t(section.heading)}</span>
              </span>
            </MenuItem>,
            ...(closed.has(section.id)
              ? []
              : section.rows.map((view) => (
                  <MenuItem
                    key={`${section.id}:${view.id}`}
                    id={`${section.id}:${view.id}`}
                    appearance="measured"
                    textValue={view.name}
                    onAction={() => onViewChange?.(view.id)}
                    className="relative min-h-(--size-list-menu-row-height)! ps-(--size-views-menu-entry-inset)!"
                  >
                    <span className="flex min-w-0 w-full items-center">
                      {isCurrent(view) ? (
                        <Icons.check
                          aria-hidden
                          className="absolute left-1.5 h-3.5 w-3.5 shrink-0 text-text"
                        />
                      ) : null}
                      <span className="min-w-0 flex-1 truncate" title={view.name}>
                        {view.name}
                      </span>
                    </span>
                  </MenuItem>
                ))),
          ])}
        </MenuSection>
        <MenuDivider className="my-0 shrink-0" />
        <MenuSection className="shrink-0 p-(--size-menu-inset)">
          <MenuItem
            id="dropdown"
            appearance="measured"
            className="min-h-(--size-list-menu-row-height)! py-1"
            {...(onAsDropdown ? { onAction: () => onAsDropdown(!asDropdown) } : later)}
          >
            <span className="flex min-w-0 w-full items-center gap-2">
              <Icons.eye aria-hidden className="h-4 w-4 shrink-0 text-text-muted" />
              <span className="min-w-0 flex-1 whitespace-normal leading-snug">
                {t(asDropdown ? "records.chrome.showAsTabs" : "records.chrome.showAsDropdown")}
              </span>
            </span>
          </MenuItem>
          {hideViewManagement ? null : <MenuDivider />}
          {hideViewManagement ? null : (
            <MenuItem
              id="new"
              appearance="measured"
              className="min-h-(--size-list-menu-row-height)! text-primary!"
              {...(onNew ? { onAction: onNew } : later)}
            >
              {t("records.chrome.newView")}
            </MenuItem>
          )}
          {hideViewManagement ? null : (
            <MenuItem
              id="manage"
              appearance="measured"
              className="min-h-(--size-list-menu-row-height)! text-primary!"
              {...(onManage ? { onAction: onManage } : later)}
            >
              {t("records.chrome.manageViews")}
            </MenuItem>
          )}
        </MenuSection>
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
      className="flex h-(--size-list-tab-height) items-center gap-3 border-b border-(--color-panel-border) bg-surface"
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
