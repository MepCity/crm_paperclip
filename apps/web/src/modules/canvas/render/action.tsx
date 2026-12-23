"use client";

import type { PartOf } from "@crm/core/canvas/model";
import type { CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import type { ModuleKey } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import { Menu, MenuGroup, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiLanguage } from "@/i18n/client-provider";
import { CANVAS_ICON_VIEWS } from "./icons";
import { cssOf } from "./style";
import { textIn } from "./view";

export interface CanvasAction {
  id: string;
  label: string;
  href?: string;
  onPress?: () => void;
  menu?: readonly { id: string; label: string; onAction: () => void }[];
  isDisabled?: boolean;
  laterModule?: ModuleKey;
}

const VARIANTS = {
  primary: "recordPrimary",
  secondary: "recordSecondary",
  link: "recordSecondary",
} as const;
const LINK_LOOK: CSSProperties = {
  background: "transparent",
  border: 0,
  boxShadow: "none",
  color: "var(--color-primary)",
};

/** A command of the standard page in the look the design gives it. */
export function CanvasButton({
  part,
  action,
  inert,
}: {
  part: PartOf<"button">;
  action: CanvasAction;
  /** Only shows what it would look like. */
  inert?: boolean;
}) {
  const language = useUiLanguage();
  const label = part.caption ? textIn(part.caption, language) : action.label;
  const Icon = part.icon ? CANVAS_ICON_VIEWS[part.icon] : null;
  const { width, margin: _margin, ...own } = part.style ?? {};
  const look = {
    variant: VARIANTS[part.look],
    size: "record",
    isDisabled: action.isDisabled,
    laterModule: action.laterModule,
    style: {
      ...(part.look === "link" ? LINK_LOOK : {}),
      ...cssOf(own),
      ...(width ? { width: "100%" } : {}),
    },
    className: "gap-1.5",
  } as const;
  const content = (
    <>
      {Icon ? <Icon aria-hidden width={15} height={15} /> : null}
      {label}
    </>
  );
  if (inert)
    return (
      <Button {...look} isDisabled={false} laterModule={undefined} excludeFromTabOrder>
        {content}
      </Button>
    );
  if (action.menu)
    return (
      <MenuTrigger>
        <Button {...look}>{content}</Button>
        <Menu appearance="record" aria-label={label}>
          <MenuGroup>
            {action.menu.map((item) => (
              <MenuItem key={item.id} id={item.id} appearance="record" onAction={item.onAction}>
                {item.label}
              </MenuItem>
            ))}
          </MenuGroup>
        </Menu>
      </MenuTrigger>
    );
  return action.href ? (
    <Link {...look} href={action.href}>
      {content}
    </Link>
  ) : (
    <Button {...look} onPress={action.onPress}>
      {content}
    </Button>
  );
}
