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
} from "@/modules/activity-add-new";

export function BoardCardActions({
  orgSlug,
  module,
  record,
  name,
  overdue,
  taskShortcut,
}: {
  orgSlug: string;
  module: string;
  record: RecordData;
  name: string;
  overdue: boolean;
  taskShortcut?: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const permissions = usePermissions();
  const entries = ACTIVITY_ADD_NEW_ENTRIES.filter(
    (entry) => permissions?.modules[entry.module]?.create !== false,
  );
  const open = (activity: ActivityModule) =>
    openActivityCreate(
      orgSlug,
      activity,
      module,
      record,
      (path) => router.push(path),
      `${window.location.pathname}${window.location.search}`,
    );
  const addLabel = t("records.kanban.addActivity", { name });
  const overdueLabel = t("records.kanban.overdueActivity");
  return (
    <footer className="record-board-card-actions">
      {overdue &&
        (taskShortcut && entries.some((entry) => entry.module === "Tasks") ? (
          <Button
            variant="icon"
            size="compact"
            className="record-board-overdue"
            aria-label={t("records.kanban.newTask", { name })}
            aria-description={overdueLabel}
            onPress={() => open("Tasks")}
          >
            <Icons.task aria-hidden className="size-4" />
          </Button>
        ) : (
          <Icons.task
            role="img"
            aria-label={overdueLabel}
            className="record-board-overdue size-4"
          />
        ))}
      {entries.length > 0 ? (
        <MenuTrigger>
          <Button
            variant="icon"
            size="compact"
            className="record-board-add-activity"
            aria-label={addLabel}
          >
            <Icons.plus aria-hidden className="size-3" />
          </Button>
          <Menu aria-label={addLabel}>
            {entries.map((entry) => (
              <MenuItem key={entry.module} id={entry.module} onAction={() => open(entry.module)}>
                {t(`metadata.modules.${entry.module}.singular`)}
              </MenuItem>
            ))}
          </Menu>
        </MenuTrigger>
      ) : null}
    </footer>
  );
}
