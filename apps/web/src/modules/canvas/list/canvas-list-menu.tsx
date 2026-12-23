"use client";

import { LIST_STYLES } from "@crm/core/canvas/model";
import { LayoutGrid, Rows3, Table } from "lucide-react";
import { useContext, useEffect } from "react";
import { Button as TriggerButton } from "react-aria-components";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuGroup, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import { designName } from "../names";
import { ListCanvasContext } from "./use-list-canvas";

const ICONS = { custom: Rows3, tile: LayoutGrid, table: Table } as const;

/** The arrow behind the presentations: every list design that is switched on, by type. */
export function CanvasListMenu({ className }: { className: string }) {
  const t = useUiTranslations();
  const canvas = useContext(ListCanvasContext);
  const permissions = usePermissions();
  const forget = canvas?.gone ? canvas.save : null;
  useEffect(() => {
    if (!forget) return;
    toast({ variant: "info", title: t("canvas.menu.gone") });
    forget("");
  }, [forget, t]);
  if (!canvas) return null;
  const { designs, active, choose, loading, settingsHref } = canvas;
  const label = t("recordUi.viewTypes.more");
  return (
    <MenuTrigger>
      <TriggerButton aria-label={label} data-active={active !== null} className={className}>
        <Icons.viewTypeArrow
          aria-hidden="true"
          className="w-(--size-list-view-type-arrow-width) h-(--size-list-view-type-arrow-height) shrink-0"
        />
      </TriggerButton>
      <Menu aria-label={t("canvas.menu.title")}>
        {LIST_STYLES.flatMap((style) => {
          const own = designs.filter((design) => design.listStyle === style);
          const Icon = ICONS[style];
          return own.length ? (
            <MenuGroup key={style} aria-label={t(`canvas.styles.${style}`)}>
              {own.map((design) => (
                <MenuItem
                  key={design.id}
                  id={design.id}
                  textValue={designName(t, design)}
                  onAction={() => choose(design.id)}
                >
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden className="size-4 shrink-0 text-text-muted" />
                    <span className="max-w-64 truncate">{designName(t, design)}</span>
                    {design.id === active?.id ? " ✓" : ""}
                  </span>
                </MenuItem>
              ))}
            </MenuGroup>
          ) : (
            []
          );
        })}
        {designs.length ? null : (
          <MenuGroup aria-label={t("canvas.menu.title")}>
            <MenuItem id="none" isDisabled>
              {t(loading ? "common.loading" : "canvas.menu.empty")}
            </MenuItem>
          </MenuGroup>
        )}
        {permissions?.admin.moduleCustomization ? (
          <MenuGroup aria-label={t("canvas.menu.manage")}>
            <MenuItem id="manage" href={settingsHref}>
              {t("canvas.menu.manage")}
            </MenuItem>
          </MenuGroup>
        ) : null}
      </Menu>
    </MenuTrigger>
  );
}
