"use client";

import type { ModuleApiName, RecordData } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { type RecordAccess, useModulePermission, useRecordPermission } from "@/lib/access";

/** Row "more" actions the reader may use: open the record's edit or clone form. */
export function RowActionsMenu({
  label,
  module,
  record,
  recordHref,
  className,
}: {
  label: string;
  /** The records' module; without it the forms themselves decide. */
  module?: ModuleApiName;
  record: RecordData & { $access?: RecordAccess };
  recordHref: string;
  className?: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const canEdit = useRecordPermission(module, "edit", record.$access);
  const canClone = useModulePermission(module, "create");
  if (!canEdit && !canClone) return null;
  return (
    <MenuTrigger>
      <Button variant="ghost" size="compact" aria-label={label} className={className}>
        <Icons.ellipsis aria-hidden className="h-4 w-4" />
      </Button>
      <Menu
        aria-label={label}
        placement="bottom start"
        onAction={(key) => router.push(`${recordHref}/${key === "clone" ? "clone" : "edit"}`)}
      >
        {canEdit && <MenuItem id="edit">{t("common.actions.edit")}</MenuItem>}
        {canClone && <MenuItem id="clone">{t("records.chrome.cloneRecord")}</MenuItem>}
      </Menu>
    </MenuTrigger>
  );
}
