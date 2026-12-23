"use client";

import type { ComponentType, SVGProps } from "react";
import { Icons } from "@/components/ui/icon";
import { useLaterModuleReason } from "@/components/ui/later-module";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

interface ViewTypeTile {
  id: string;
  /**
   * Our own accessible name. `list-views.md` › View type switcher records that all seven controls
   * are unnamed in the reference and that only the bulleted-list presentation is confirmed, so the
   * names describe the measured glyph instead of inventing a reference view type.
   */
  labelKey: MessageKey;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** The row's ink box for this glyph; the svg box is the ink box for the outline glyphs. */
  sizeClass: string;
}

const TILES: readonly ViewTypeTile[] = [
  {
    id: "list",
    labelKey: "recordUi.viewTypes.list",
    icon: Icons.viewTypeList,
    sizeClass: "w-(--size-list-view-type-list) h-(--size-list-view-type-list)",
  },
  {
    id: "split",
    labelKey: "recordUi.viewTypes.split",
    icon: Icons.viewTypeSplit,
    sizeClass: "w-(--size-list-view-type-split) h-(--size-list-view-type-split)",
  },
  {
    id: "grid",
    labelKey: "recordUi.viewTypes.grid",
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
    id: "connected",
    labelKey: "recordUi.viewTypes.connected",
    icon: Icons.viewTypeConnected,
    sizeClass:
      "w-(--size-list-view-type-connected-width) h-(--size-list-view-type-connected-height)",
  },
  {
    id: "cards",
    labelKey: "recordUi.viewTypes.cards",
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
 * The presentation switcher: six view-type tiles and the trailing overflow arrow on a 32 px pitch.
 *
 * Interim: the list presentation is the only type the module implements, so the other tiles and
 * the arrow are visible with `aria-disabled="true"` and do nothing when activated. Their names are
 * ours; the reference exposes no accessible names for these controls.
 */
export function ViewTypeSwitcher({
  presentation,
  onPresentationChange,
  tileIds,
}: {
  presentation?: "table" | "board";
  onPresentationChange?: (presentation: "table" | "board") => void;
  /** Tile ids to draw, in order; omitted draws all six tiles (Tasks has no Sheet tile). */
  tileIds?: readonly string[];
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
      {TILES.filter((tile) => !tileIds || tileIds.includes(tile.id)).map((tile) => {
        const target = tile.id === "list" ? "table" : tile.id === "split" ? "board" : null;
        const enabled = Boolean(presentation && target);
        const active = presentation ? target === presentation : tile.id === "list";
        const Icon = tile.icon;
        return (
          <button
            key={tile.id}
            type="button"
            aria-label={t(
              presentation && tile.id === "split" ? "recordUi.viewTypes.board" : tile.labelKey,
            )}
            aria-pressed={active}
            aria-disabled={enabled || active ? undefined : true}
            {...(enabled || active ? {} : unavailable)}
            onClick={enabled && target ? () => onPresentationChange?.(target) : undefined}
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
