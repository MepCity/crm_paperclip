"use client";

import { LIST_STYLES } from "@crm/core/canvas/model";
import { LayoutGrid, Rows3, Table } from "lucide-react";
import { useContext, useEffect } from "react";
import { Button as TriggerButton } from "react-aria-components";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { ListCanvasContext } from "./use-list-canvas";

export const CANVAS_LIST_ICONS = { custom: Rows3, tile: LayoutGrid, table: Table } as const;

export function CanvasListMenu({
  className,
  onSplit,
}: {
  className: string;
  onSplit?: () => void;
}) {
  const t = useUiTranslations();
  const canvas = useContext(ListCanvasContext);
  const forget = canvas?.gone ? canvas.save : null;
  useEffect(() => {
    if (!forget) return;
    toast({ variant: "info", title: t("canvas.menu.gone") });
    forget("");
  }, [forget, t]);
  if (!canvas) return null;
  return (
    <MenuTrigger>
      <TriggerButton aria-label={t("recordUi.viewTypes.more")} className={className}>
        <Icons.viewTypeArrow
          aria-hidden="true"
          className="w-(--size-list-view-type-arrow-width) h-(--size-list-view-type-arrow-height) shrink-0"
        />
      </TriggerButton>
      <Menu
        aria-label={t("canvas.menu.title")}
        width="viewTypes"
        appearance="measured"
        placement="bottom start"
        autoFocus={true}
      >
        {LIST_STYLES.map((style) => {
          const design = canvas.designFor(style);
          const Icon = CANVAS_LIST_ICONS[style];
          const label = t(`canvas.styles.${style}`);
          return (
            <MenuItem
              key={style}
              appearance="measured"
              textValue={label}
              isDisabled={!design}
              onAction={() => design && canvas.choose(design.id)}
            >
              <span className="flex items-center gap-2">
                <Icon
                  aria-hidden
                  className="size-(--size-view-types-menu-icon) shrink-0 text-text-muted"
                />
                {label}
              </span>
            </MenuItem>
          );
        })}
        {onSplit ? (
          <MenuItem appearance="measured" textValue={t("canvas.menu.split")} onAction={onSplit}>
            <span className="flex items-center gap-2">
              <Icons.viewTypeCards
                aria-hidden
                className="size-(--size-view-types-menu-icon) shrink-0 text-text-muted"
              />
              {t("canvas.menu.split")}
            </span>
          </MenuItem>
        ) : null}
      </Menu>
    </MenuTrigger>
  );
}
