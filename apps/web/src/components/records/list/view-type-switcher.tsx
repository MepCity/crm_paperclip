"use client";

import type { ComponentType, SVGProps } from "react";
import { Icons } from "@/components/ui/icon";
import { useLaterModuleReason } from "@/components/ui/later-module";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  BUILT_PRESENTATIONS,
  LIST_PRESENTATIONS,
  type ListPresentation,
} from "../presentations/presentation";

interface ViewTypeTile {
  id: ListPresentation;
  /** The reference names these controls only by their type, which each tile carries in its data. */
  labelKey: MessageKey;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** The row's ink box for this glyph; the svg box is the ink box for the outline glyphs. */
  sizeClass: string;
}

const TILES: readonly ViewTypeTile[] = [
  {
    id: "table",
    labelKey: "recordUi.viewTypes.list",
    icon: Icons.viewTypeList,
    sizeClass: "w-(--size-list-view-type-list) h-(--size-list-view-type-list)",
  },
  {
    id: "board",
    labelKey: "recordUi.viewTypes.kanban",
    icon: Icons.viewTypeSplit,
    sizeClass: "w-(--size-list-view-type-split) h-(--size-list-view-type-split)",
  },
  {
    id: "sheet",
    labelKey: "recordUi.viewTypes.sheet",
    icon: Icons.viewTypeGrid,
    sizeClass: "w-(--size-list-view-type-grid) h-(--size-list-view-type-grid)",
  },
  {
    id: "chart",
    labelKey: "recordUi.viewTypes.chart",
    icon: Icons.viewTypeChart,
    sizeClass: "w-(--size-list-view-type-chart) h-(--size-list-view-type-chart)",
  },
  {
    id: "timeline",
    labelKey: "recordUi.viewTypes.timeline",
    icon: Icons.viewTypeConnected,
    sizeClass:
      "w-(--size-list-view-type-connected-width) h-(--size-list-view-type-connected-height)",
  },
  {
    id: "split",
    labelKey: "recordUi.viewTypes.split",
    icon: Icons.viewTypeCards,
    sizeClass: "w-(--size-list-view-type-cards-width) h-(--size-list-view-type-cards-height)",
  },
];

const TILE_BASE =
  "flex h-(--size-list-view-icon) w-(--size-list-view-icon) shrink-0 cursor-default items-center " +
  "justify-center rounded-(--radius-list-toolbar-tile) bg-transparent outline-none " +
  "text-(--color-text-muted) data-[active=true]:bg-primary-subtle data-[active=true]:text-primary " +
  "data-hovered:bg-surface-hover data-focus-visible:ring-2 data-focus-visible:ring-focus-ring";

/**
 * The presentation switcher: the view-type tiles a module offers and the trailing overflow arrow.
 * What the arrow opens was never observed, so it is visible and unavailable.
 */
export function ViewTypeSwitcher({
  presentation = "table",
  onPresentationChange,
  offered = LIST_PRESENTATIONS,
}: {
  presentation?: ListPresentation;
  onPresentationChange?: (presentation: ListPresentation) => void;
  /** The presentations of the module; Activities have no sheet, Calls and Meetings no timeline. */
  offered?: readonly ListPresentation[];
} = {}) {
  const t = useUiTranslations();
  const laterReason = useLaterModuleReason();
  const unavailable = { title: laterReason, "aria-description": laterReason };
  return (
    <div
      className="flex items-center gap-(--size-list-view-switcher-gap)"
      data-view-type-switcher
      data-part="view-type-switcher"
    >
      {TILES.filter((tile) => offered.includes(tile.id)).map((tile) => {
        const active = tile.id === presentation;
        const label = t(tile.labelKey);
        const Icon = tile.icon;
        const built = BUILT_PRESENTATIONS.includes(tile.id);
        return (
          <button
            key={tile.id}
            type="button"
            aria-label={label}
            title={label}
            aria-pressed={active}
            {...(built ? {} : unavailable)}
            aria-disabled={!built || undefined}
            onClick={() => {
              if (built && !active) onPresentationChange?.(tile.id);
            }}
            data-active={active}
            className={TILE_BASE}
          >
            <Icon aria-hidden="true" className={`${tile.sizeClass} shrink-0`} />
          </button>
        );
      })}
      <button
        type="button"
        aria-label={t("recordUi.viewTypes.more")}
        aria-disabled={true}
        {...unavailable}
        data-active={false}
        className={TILE_BASE}
      >
        <Icons.viewTypeArrow
          aria-hidden="true"
          className="w-(--size-list-view-type-arrow-width) h-(--size-list-view-type-arrow-height) shrink-0"
        />
      </button>
    </div>
  );
}
