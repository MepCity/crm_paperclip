"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";

/** Row "more" actions: open the record's edit or clone form. */
export function RowActionsMenu({
  label,
  recordHref,
  className,
}: {
  label: string;
  recordHref: string;
  className?: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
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
        <MenuItem id="edit">{t("common.actions.edit")}</MenuItem>
        <MenuItem id="clone">{t("records.chrome.cloneRecord")}</MenuItem>
      </Menu>
    </MenuTrigger>
  );
}
