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

/**
 * The arrow behind the presentations: the three kinds of list design, each with the designs that
 * are switched on. A kind leads to where designs are made, for whoever may make them.
 */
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
  const { designs, active, choose, settingsHref } = canvas;
  const manages = permissions?.admin.moduleCustomization === true;
  const label = t("recordUi.viewTypes.more");
  return (
    <MenuTrigger>
      <TriggerButton aria-label={label} data-active={active !== null} className={className}>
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
          const own = designs.filter((design) => design.listStyle === style);
          const Icon = ICONS[style];
          const title = t(`canvas.styles.${style}`);
          return (
            <MenuGroup key={style} aria-label={title}>
              <MenuItem
                id={`style-${style}`}
                appearance="measured"
                textValue={title}
                isDisabled={!manages}
                href={manages ? settingsHref : undefined}
              >
                <span className="flex items-center gap-2">
                  <Icon
                    aria-hidden
                    className="size-(--size-view-types-menu-icon) shrink-0 text-text-muted"
                  />
                  {title}
                </span>
              </MenuItem>
              {own.map((design) => (
                <MenuItem
                  key={design.id}
                  id={design.id}
                  appearance="measured"
                  textValue={designName(t, design)}
                  onAction={() => choose(design.id)}
                >
                  <span className="flex min-w-0 items-center gap-2 ps-6">
                    <span className="min-w-0 truncate">{designName(t, design)}</span>
                    {design.id === active?.id ? " ✓" : ""}
                  </span>
                </MenuItem>
              ))}
            </MenuGroup>
          );
        })}
      </Menu>
    </MenuTrigger>
  );
}
