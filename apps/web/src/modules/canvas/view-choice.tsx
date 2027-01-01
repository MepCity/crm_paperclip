"use client";

import type { CanvasView } from "@crm/core/canvas/model";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";

/** The design a person may use on a page or a form, and whether they do. */
export interface CanvasChoice {
  loading: boolean;
  /** The design of the person's profile; null without one, or when it could not be read. */
  design: CanvasView | null;
  /** The person looks at the standard view although there is a design. */
  standard: boolean;
  setStandard: (standard: boolean) => void;
}

/** Lists the views a person may look at, with the open one checked. */
export function CanvasViewChoice({
  canvas,
  label,
  designed,
  caretClassName,
  placement,
  ...button
}: {
  canvas?: CanvasChoice;
  /** What the list is called. */
  label: string;
  /** What the design is called in the list. */
  designed: string;
  caretClassName?: string;
  placement?: ComponentProps<typeof Menu>["placement"];
} & Pick<ComponentProps<typeof Button>, "variant" | "size" | "className">) {
  const t = useUiTranslations();
  const view = canvas?.design && !canvas.standard ? "designed" : "standard";
  const standard = t("records.chrome.standardView");
  return (
    <MenuTrigger>
      <Button type="button" {...button}>
        <span>{view === "designed" ? designed : standard}</span>
        <Icons.chevronDown aria-hidden className={caretClassName} />
      </Button>
      <Menu
        aria-label={label}
        placement={placement}
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={[view]}
        onAction={(key) => {
          if (key !== view) canvas?.setStandard(key === "standard");
        }}
      >
        <MenuItem id="standard">{standard}</MenuItem>
        {canvas?.design ? <MenuItem id="designed">{designed}</MenuItem> : null}
      </Menu>
    </MenuTrigger>
  );
}
