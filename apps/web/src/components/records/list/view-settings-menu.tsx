"use client";

import type { ComponentType, ReactNode, SVGProps } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import {
  Menu,
  MenuDivider,
  MenuItem,
  MenuTrigger,
  Submenu,
  SubmenuTrigger,
} from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { LIST_PER_PAGE_OPTIONS, type ListPerPage } from "@/lib/records/list-search-params";

export interface ViewSettingsMenuProps {
  onManageColumns?: () => void;
  /** Gives all columns their default width back; absent while they have it. */
  onResetColumnSize?: () => void;
  /** Page size in effect: the address value when it carries `per_page`, otherwise the stored preference. */
  perPage: ListPerPage;
  onPerPageChange: (perPage: ListPerPage) => void;
  wrapText: boolean;
  onWrapTextChange: (wrapText: boolean) => void;
}

const iconWidth = "w-(--size-menu-icon) h-(--size-menu-icon) shrink-0";

/** Solid small right triangle for submenus, at the row's right edge. */
const submenuIndicatorClass =
  "h-(--size-list-filter-chevron-width) w-(--size-list-filter-chevron-height) shrink-0 text-(--color-form-caret)";

/** 6 px container margin + 10 px row padding, 16 px icon + 9 px gap = 25 px text offset. */
const settingsRowClass =
  "px-(--size-settings-menu-item-padding-inline)! gap-(--size-settings-menu-icon-gap)!";

/**
 * `typography.md` › Table settings row value (measured from `list-settings`, wght 640–660)
 * is heavier than the row label (Table settings row label, wght 420), so only the value
 * leaves the menu item's `font-normal`; `--font-weight-bold` (650) sits in that band.
 */
const rowValueClass = "ml-auto shrink-0 font-bold";

/**
 * View Settings control for the header's trailing cell: the page size submenu and the
 * text choice (wrap or clip) under View Mode. Metadata consumers can supply Manage Columns;
 * Reset Column Size is disabled while no column of the view was resized.
 *
 * `list-settings` names each parent row by its label plus the value in effect
 * ("Records Per Page 30", "View Mode Wrap Text") and puts one glyph at the row's start,
 * so glyph, label and value are drawn in that order. The submenu popover takes its name
 * from the trigger row, which is how `list-page-size` names it ("Records Per Page 30").
 */
export function ViewSettingsMenu({
  onManageColumns,
  onResetColumnSize,
  perPage,
  onPerPageChange,
  wrapText,
  onWrapTextChange,
}: ViewSettingsMenuProps) {
  const t = useUiTranslations();
  const wrapTextLabel = t("records.chrome.wrapText");
  const perPageLabel = `${t("records.chrome.recordsPerPage")} ${perPage}`;
  const clipTextLabel = t("records.chrome.clipText");
  const modeLabel = wrapText ? wrapTextLabel : clipTextLabel;
  const viewModeLabel = `${t("records.chrome.viewMode")} ${modeLabel}`;
  return (
    <MenuTrigger>
      <Button
        variant="ghost"
        size="listIcon"
        aria-label={t("records.chrome.viewSettings")}
        className="shrink-0 aria-expanded:rounded-(--radius-list-toolbar-tile) aria-expanded:border aria-expanded:border-(--color-control-border) aria-expanded:bg-surface!"
      >
        <Icons.settingsSliders aria-hidden="true" className={iconWidth} />
      </Button>
      <Menu
        width="settings"
        appearance="measured"
        notch
        offset={7}
        aria-label={t("records.chrome.viewSettings")}
        shouldCloseOnInteractOutside={(element) =>
          !element.closest('[data-trigger="SubmenuTrigger"]')
        }
      >
        {onManageColumns ? (
          <MenuItem
            appearance="measured"
            id="manage-columns"
            textValue={t("records.actions.manageColumns")}
            className={settingsRowClass}
            shouldCloseOnSelect
            onAction={onManageColumns}
          >
            <Icons.settings aria-hidden="true" className={iconWidth} />
            <span>{t("records.actions.manageColumns")}</span>
          </MenuItem>
        ) : null}
        {onManageColumns ? (
          <>
            <MenuItem
              appearance="measured"
              id="reset-column-size"
              textValue={t("records.chrome.resetColumnSize")}
              className={settingsRowClass}
              shouldCloseOnSelect
              isDisabled={!onResetColumnSize}
              onAction={onResetColumnSize}
            >
              <Icons.columns aria-hidden="true" className={iconWidth} />
              <span>{t("records.chrome.resetColumnSize")}</span>
            </MenuItem>
            <MenuDivider />
          </>
        ) : null}
        <SubmenuTrigger>
          <MenuItem
            appearance="measured"
            id="records-per-page"
            aria-label={perPageLabel}
            textValue={perPageLabel}
            className={settingsRowClass}
          >
            <RowContent
              icon={Icons.list}
              label={t("records.chrome.recordsPerPage")}
              value={String(perPage)}
            />
          </MenuItem>
          <Submenu
            ariaLabel={t("records.chrome.recordsPerPage")}
            selectionMode="single"
            selectedKeys={[perPage]}
          >
            {LIST_PER_PAGE_OPTIONS.map((option) => (
              <MenuItem
                key={option}
                appearance="measured"
                id={option}
                textValue={String(option)}
                shouldCloseOnSelect
                onAction={() => onPerPageChange(option)}
              >
                {({ isSelected }) => <MarkedRow isMarked={isSelected}>{option}</MarkedRow>}
              </MenuItem>
            ))}
          </Submenu>
        </SubmenuTrigger>
        <SubmenuTrigger>
          <MenuItem
            appearance="measured"
            id="view-mode"
            aria-label={viewModeLabel}
            textValue={viewModeLabel}
            className={settingsRowClass}
          >
            <RowContent icon={Icons.eye} label={t("records.chrome.viewMode")} value={modeLabel} />
          </MenuItem>
          <Submenu
            ariaLabel={t("records.chrome.viewMode")}
            selectionMode="single"
            selectedKeys={[wrapText ? "wrap-text" : "clip-text"]}
          >
            {[
              { id: "wrap-text", label: wrapTextLabel, wraps: true },
              { id: "clip-text", label: clipTextLabel, wraps: false },
            ].map((mode) => (
              <MenuItem
                key={mode.id}
                appearance="measured"
                id={mode.id}
                textValue={mode.label}
                shouldCloseOnSelect
                onAction={() => onWrapTextChange(mode.wraps)}
              >
                {({ isSelected }) => <MarkedRow isMarked={isSelected}>{mode.label}</MarkedRow>}
              </MenuItem>
            ))}
          </Submenu>
        </SubmenuTrigger>
      </Menu>
    </MenuTrigger>
  );
}

/**
 * One parent row in the order the capture shows it: leading glyph, label, then the value
 * in effect pushed to the right edge, with the submenu chevron last.
 */
function RowContent({
  icon: Icon,
  label,
  value,
}: {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  value: string;
}) {
  return (
    <>
      <Icon aria-hidden="true" className={iconWidth} />
      <span>{label}</span>
      <span className={rowValueClass}>{value}</span>
      <Icons.filterChevronRight aria-hidden="true" className={submenuIndicatorClass} />
    </>
  );
}

function MarkedRow({ isMarked, children }: { isMarked: boolean; children: ReactNode }) {
  return (
    <>
      {isMarked ? (
        <Icons.check aria-hidden="true" className={iconWidth} />
      ) : (
        <span aria-hidden="true" className={iconWidth} />
      )}
      {children}
    </>
  );
}
