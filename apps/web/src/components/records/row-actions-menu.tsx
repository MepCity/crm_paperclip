"use client";

import type { ModuleApiName, RecordData } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger, Submenu, SubmenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { type RecordAccess, useModulePermission, useRecordPermission } from "@/lib/access";
import { usePlacedButtons } from "@/modules/custom-actions/placed-buttons";
import { useRowMenu } from "./row-menu";

/** Row "more" actions the reader may use: Edit, then what the list offers, or else Clone. */
export function RowActionsMenu({
  label,
  module,
  record,
  recordHref,
  className,
  buttonsOnly = false,
}: {
  label: string;
  /** The records' module; without it the forms themselves decide. */
  module?: ModuleApiName;
  record: RecordData & { $access?: RecordAccess };
  recordHref: string;
  className?: string;
  /** The list has no row menu of its own: only the buttons of the organization are offered. */
  buttonsOnly?: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const placed = usePlacedButtons();
  const buttons = placed.at("row");
  const rowMenu = useRowMenu();
  const actions = buttonsOnly ? [] : (rowMenu?.(record) ?? []);
  const canEdit = useRecordPermission(module, "edit", record.$access) && !buttonsOnly;
  const canClone = useModulePermission(module, "create") && !buttonsOnly && !rowMenu;
  if (!canEdit && !canClone && !buttons.length && !actions.length) return null;
  return (
    <MenuTrigger>
      <Button variant="ghost" size="compact" aria-label={label} className={className}>
        <Icons.ellipsis aria-hidden className="h-4 w-4" />
      </Button>
      <Menu
        aria-label={label}
        placement="bottom start"
        onAction={(key) => {
          const button = buttons.find(({ id }) => id === key);
          const action = actions.find(({ id }) => id === key);
          if (action) action.onAction();
          else if (button) placed.press(button, { recordIds: [record.id] });
          else router.push(`${recordHref}/${key === "clone" ? "clone" : "edit"}`);
        }}
      >
        {canEdit && <MenuItem id="edit">{t("common.actions.edit")}</MenuItem>}
        {canClone && <MenuItem id="clone">{t("records.chrome.cloneRecord")}</MenuItem>}
        {actions.map((action) =>
          action.submenu ? (
            <SubmenuTrigger key={action.id}>
              <MenuItem id={action.id} textValue={action.label}>
                <span className="flex items-center justify-between gap-3">
                  {action.label}
                  <Icons.chevronRight aria-hidden className="h-4 w-4 shrink-0" />
                </span>
              </MenuItem>
              <Submenu ariaLabel={action.label}>
                {action.submenu.map((child) => (
                  <MenuItem key={child.id} id={child.id} onAction={child.onAction}>
                    {child.label}
                  </MenuItem>
                ))}
              </Submenu>
            </SubmenuTrigger>
          ) : (
            <MenuItem key={action.id} id={action.id}>
              {action.label}
            </MenuItem>
          ),
        )}
        {buttons.map(({ id, name }) => (
          <MenuItem key={id} id={id}>
            {name}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}
