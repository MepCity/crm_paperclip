"use client";

import type { RecordData } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import {
  ACTIVITY_ADD_NEW_ENTRIES,
  type ActivityModule,
  openActivityCreate,
} from "../activity-add-new";

/** The task and add-activity buttons in the corner of a deal card; both open the create form. */
export function DealCardActions({ orgSlug, deal }: { orgSlug: string; deal: RecordData }) {
  const t = useUiTranslations();
  const router = useRouter();
  const permissions = usePermissions();
  const entries = ACTIVITY_ADD_NEW_ENTRIES.filter(
    (entry) => permissions?.modules[entry.module]?.create !== false,
  );
  if (entries.length === 0) return null;
  const open = (activity: ActivityModule) =>
    openActivityCreate(
      orgSlug,
      activity,
      "Deals",
      deal,
      (path) => router.push(path),
      `${window.location.pathname}${window.location.search}`,
    );
  const name = (module: Exclude<ActivityModule, "Appointments">) =>
    t(`metadata.modules.${module}.singular`);
  const dealName = String(deal.fields.Deal_Name ?? "");
  return (
    <footer className="record-board-card-actions">
      {entries.some((entry) => entry.module === "Tasks") ? (
        <Button
          variant="icon"
          size="compact"
          aria-label={t("records.kanban.newTask", { name: dealName })}
          onPress={() => open("Tasks")}
        >
          <Icons.task aria-hidden className="size-4" />
        </Button>
      ) : null}
      <MenuTrigger>
        <Button
          variant="icon"
          size="compact"
          aria-label={t("records.kanban.addActivity", { name: dealName })}
        >
          <Icons.plus aria-hidden className="size-4" />
        </Button>
        <Menu aria-label={t("records.kanban.addActivity", { name: dealName })}>
          {entries.map((entry) => (
            <MenuItem key={entry.module} id={entry.module} onAction={() => open(entry.module)}>
              {name(entry.module)}
            </MenuItem>
          ))}
        </Menu>
      </MenuTrigger>
    </footer>
  );
}
