"use client";

import {
  DASHBOARD_ACCESS,
  type DashboardAccess,
  type DashboardInput,
} from "@crm/core/dashboards/types";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ShareSubjects } from "./port";

export type DashboardSettings = Pick<
  DashboardInput,
  "name" | "description" | "folder" | "access" | "sharedUsers" | "sharedRoles"
>;

/** Name, folder and audience of a dashboard. */
export function SettingsDialog({
  initial,
  folders,
  subjects,
  onApply,
  onCancel,
}: {
  initial: DashboardSettings;
  folders: readonly string[];
  subjects: ShareSubjects;
  onApply(settings: DashboardSettings): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const folderList = useId();
  const [draft, setDraft] = useState(initial);
  const update = (patch: Partial<DashboardSettings>) => setDraft({ ...draft, ...patch });
  const choices = (list: ShareSubjects["users"]) =>
    list.map(({ id, name }) => ({ id, label: name }));
  const complete =
    draft.name.trim() !== "" &&
    (draft.access !== "selected" || draft.sharedUsers.length + draft.sharedRoles.length > 0);
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(560px, 95vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="space-y-5 p-8">
        <h2 id={titleId} className="text-xl font-semibold">
          {t("dashboards.settings")}
        </h2>
        <TextField
          label={t("modules.observedFlows.dashboardName")}
          value={draft.name}
          maxLength={255}
          autoFocus
          onChange={(name) => update({ name })}
        />
        <TextField
          label={t("modules.observedFlows.dashboardDescription")}
          value={draft.description}
          maxLength={4000}
          onChange={(description) => update({ description })}
        />
        <label className="block">
          <span className="mb-1 block">{t("dashboards.folder")}</span>
          <input
            type="text"
            className={`${controlClass} w-full`}
            list={folderList}
            maxLength={100}
            value={draft.folder}
            onChange={(event) => update({ folder: event.target.value })}
          />
          <datalist id={folderList}>
            {folders.map((folder) => (
              <option key={folder} value={folder} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="mb-1 block">{t("dashboards.sharing")}</span>
          <select
            className={`${controlClass} w-full`}
            value={draft.access}
            onChange={(event) => update({ access: event.target.value as DashboardAccess })}
          >
            {DASHBOARD_ACCESS.map((access) => (
              <option key={access} value={access}>
                {t(`dashboards.access.${access}`)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-sm text-text-muted">{t("dashboards.sharingHint")}</span>
        </label>
        {draft.access === "selected" && (
          <>
            <MultiSelect
              label={t("dashboards.sharedUsers")}
              placeholder={t("dashboards.chooseUsers")}
              options={choices(subjects.users)}
              value={draft.sharedUsers}
              onChange={(sharedUsers) => update({ sharedUsers })}
            />
            <MultiSelect
              label={t("dashboards.sharedRoles")}
              placeholder={t("dashboards.chooseRoles")}
              options={choices(accessNames(subjects.roles, t))}
              value={draft.sharedRoles}
              onChange={(sharedRoles) => update({ sharedRoles })}
            />
          </>
        )}
        <footer className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            isDisabled={!complete}
            onPress={() =>
              onApply({ ...draft, name: draft.name.trim(), folder: draft.folder.trim() })
            }
          >
            {t("common.actions.save")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
