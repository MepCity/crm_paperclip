"use client";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";

export interface TabMenuActions {
  pinned: boolean;
  /** A board, chart or other picture of the view is not edited from its tab. */
  hideEdit?: boolean;
  onEdit?: () => void;
  onPin?: () => void;
  onClone?: () => void;
  onClose?: () => void;
  onDelete?: () => void;
}

/** The arrow on the tab of a view: always the same five commands, muted where not allowed. */
export function ViewTabMenu({
  viewName,
  pinned,
  hideEdit,
  onEdit,
  onPin,
  onClone,
  onClose,
  onDelete,
}: TabMenuActions & { viewName: string }) {
  const t = useUiTranslations();
  const items = [
    { id: "edit", text: "common.customViews.tab.edit", run: onEdit },
    { id: "pin", text: `common.customViews.tab.${pinned ? "unpin" : "pin"}`, run: onPin },
    { id: "clone", text: "common.customViews.tab.clone", run: onClone },
    { id: "close", text: "common.customViews.tab.close", run: onClose },
    { id: "delete", text: "common.customViews.deleteView", run: onDelete },
  ] as const;
  return (
    <MenuTrigger>
      <Button
        variant="ghost"
        size="listIcon"
        aria-label={t("common.customViews.tab.options", { name: viewName })}
        className="absolute inset-y-0 right-0 opacity-0 focus-visible:opacity-100 aria-expanded:opacity-100 group-hover/tab:opacity-100"
      >
        <Icons.chevronDown aria-hidden className="h-4 w-4" />
      </Button>
      <Menu
        aria-label={t("common.customViews.tab.options", { name: viewName })}
        placement="bottom start"
      >
        {items
          .filter(({ id }) => id !== "edit" || !hideEdit)
          .map(({ id, text, run }) => (
            <MenuItem key={id} id={id} isDisabled={!run} onAction={run}>
              {t(text)}
            </MenuItem>
          ))}
      </Menu>
    </MenuTrigger>
  );
}
