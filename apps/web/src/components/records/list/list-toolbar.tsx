"use client";

import type { SortSpec } from "@crm/core/records";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import {
  Menu,
  type MenuAction,
  MenuItem,
  MenuTrigger,
  Submenu,
  SubmenuTrigger,
} from "@/components/ui/menu";
import { SplitButton, type SplitButtonProps } from "@/components/ui/split-button";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ListPresentation } from "../presentations/presentation";
import { AppliedDot, SortPopover, type SortPopoverProps } from "./sort-popover";
import { ViewTypeSwitcher } from "./view-type-switcher";

export interface ListToolbarProps {
  presentation?: ListPresentation;
  onPresentationChange?: (presentation: ListPresentation) => void;
  filterOpen: boolean;
  onFilterChange: (open: boolean) => void;
  /** The panel restricts the list: the filter button is marked and this takes the filter off. */
  onFilterClear?: () => void;
  saveFilter?: ReactNode;
  /** Omitted: the refresh button is not drawn (stage board presentation). */
  onRefresh?: () => void;
  fields: SortPopoverProps["fields"];
  sort: SortSpec | null;
  onSortApply: (sort: SortSpec | null) => void;
  create: SplitButtonProps;
  createControl?: ReactNode;
  /** Buttons of the organization, before the create control. */
  extraActions?: ReactNode;
  /** Profile has no create permission: the create control is not drawn. */
  hideCreate?: boolean;
  actions?: readonly MenuAction[];
  /** Presentations of the module; omitted offers all of them. */
  presentations?: readonly ListPresentation[];
  /** A chart has no order of records. */
  sortDisabled?: boolean;
  /** Measured Actions menu width in px; omitted keeps the shared width. */
  actionsMenuWidth?: number;
}

export function ListToolbar({
  presentation,
  onPresentationChange,
  filterOpen,
  onFilterChange,
  onFilterClear,
  saveFilter,
  onRefresh,
  fields,
  sort,
  onSortApply,
  create,
  createControl,
  extraActions,
  hideCreate,
  actions = [],
  presentations,
  sortDisabled,
  actionsMenuWidth,
}: ListToolbarProps) {
  const t = useUiTranslations();
  const notAvailable = t("records.bulk.notAvailable");
  return (
    <div
      className="flex h-(--size-list-toolbar-height) items-center justify-between gap-3"
      data-list-toolbar
    >
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="listFilter"
          aria-pressed={filterOpen}
          onPress={() => onFilterChange(!filterOpen)}
          className="gap-(--size-list-filter-toggle-icon-gap) rounded-(--radius-list-toolbar-tile)! aria-pressed:bg-(--color-surface-active)"
        >
          <Icons.filterToggle
            aria-hidden="true"
            className="h-(--size-list-filter-toggle-icon-height) w-(--size-list-filter-toggle-icon-width) shrink-0 text-(--color-list-filter-toggle-icon)"
          />
          {t("records.list.filter")}
          {onFilterClear ? <AppliedDot /> : null}
        </Button>
        {onFilterClear ? (
          <ClearButton label={t("records.filter.clearApplied")} onPress={onFilterClear} />
        ) : null}
        {saveFilter}
        <SortPopover fields={fields} sort={sort} onApply={onSortApply} isDisabled={sortDisabled} />
        {sort && !sortDisabled ? (
          <ClearButton label={t("records.list.clearSort")} onPress={() => onSortApply(null)} />
        ) : null}
        <span className="ml-(--size-list-view-switcher-offset)">
          <ViewTypeSwitcher
            presentation={presentation}
            onPresentationChange={onPresentationChange}
            offered={presentations}
          />
        </span>
        {onRefresh ? (
          <Button
            variant="ghost"
            size="listIcon"
            aria-label={t("records.list.refresh")}
            onPress={onRefresh}
          >
            <Icons.refresh
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-(--color-text-muted)"
            />
          </Button>
        ) : null}
      </div>
      <div className="flex items-center gap-(--size-button-gap)">
        {extraActions}
        {hideCreate ? null : (createControl ?? <SplitButton {...create} />)}
        {actions.length > 0 && (
          <MenuTrigger>
            <Button variant="secondary" size="actions" aria-label={t("records.list.actions")}>
              <Icons.ellipsis aria-hidden="true" className="h-4 w-4 shrink-0" />
            </Button>
            <Menu
              width="actions"
              widthPx={actionsMenuWidth}
              shouldCloseOnInteractOutside={(element) =>
                !element.closest('[data-trigger="SubmenuTrigger"]')
              }
              onAction={(key) =>
                actions.find((item) => item.id === key && !item.laterModule)?.onAction()
              }
            >
              {actions.map((item) => {
                const reason =
                  item.unavailableReason ??
                  (item.laterModule && !item.submenu ? notAvailable : undefined);
                const row = (
                  <MenuItem
                    key={item.id}
                    id={item.id}
                    textValue={item.label}
                    laterModule={item.submenu ? undefined : item.laterModule}
                    isDisabled={item.isDisabled || Boolean(item.unavailableReason)}
                    className={[
                      item.separatorBefore ? "mt-1 border-t border-border pt-1" : "",
                      reason ? "opacity-50" : "",
                    ].join(" ")}
                  >
                    <span className="flex items-center justify-between gap-3" title={reason}>
                      <span className="flex items-center gap-1">
                        {item.label}
                        {item.accent ? <AccentMark /> : null}
                      </span>
                      {item.submenuIndicator || item.submenu ? (
                        <Icons.chevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
                      ) : null}
                    </span>
                  </MenuItem>
                );
                return item.submenu ? (
                  <SubmenuTrigger key={item.id}>
                    {row}
                    <Submenu ariaLabel={item.label} placement="left top">
                      {item.submenu.map((child) => (
                        <MenuItem
                          key={child.id}
                          id={child.id}
                          textValue={child.label}
                          appearance="measured"
                          laterModule={child.laterModule}
                          className={child.laterModule ? "opacity-50" : undefined}
                          onAction={child.onAction}
                        >
                          <span title={child.laterModule ? notAvailable : undefined}>
                            {child.label}
                          </span>
                          {child.accent ? <AccentMark /> : null}
                        </MenuItem>
                      ))}
                    </Submenu>
                  </SubmenuTrigger>
                ) : (
                  row
                );
              })}
            </Menu>
          </MenuTrigger>
        )}
      </div>
    </div>
  );
}

function ClearButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Button variant="ghost" size="listIcon" aria-label={label} onPress={onPress}>
      <Icons.close aria-hidden="true" className="h-4 w-4 shrink-0" />
    </Button>
  );
}

function AccentMark() {
  return <Icons.sparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-amber" />;
}
