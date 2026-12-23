"use client";

import type { BusinessHours } from "@crm/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { DEFAULT_CALENDAR_PREFERENCES } from "@/modules/calendar/calendar-model";
import { isWorkWeek, WorkWeekFields } from "@/modules/calendar/work-week-fields";
import { CompanyTabs } from "./company-tabs";

export function BusinessHoursScreen({
  orgSlug,
  hours,
  onSave,
}: {
  orgSlug: string;
  /** Null until the organization has set them. */
  hours: BusinessHours | null;
  onSave(hours: BusinessHours): Promise<ActionState>;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const router = useRouter();
  const { defaultView: _, ...standard } = DEFAULT_CALENDAR_PREFERENCES;
  const [draft, setDraft] = useState<BusinessHours>(
    hours ?? { ...standard, workDays: [...standard.workDays] },
  );
  const [pending, setPending] = useState(false);
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const [notice, setNotice] = useState<{ failed: boolean; text: string } | null>(null);

  async function save() {
    if (!isWorkWeek(draft)) {
      setNotice({ failed: true, text: t("modules.calendar.settingsInvalid") });
      return;
    }
    setPending(true);
    const result = await onSave(draft).catch(() => null);
    setPending(false);
    if (result?.status === "success") {
      keep(draft);
      setNotice({ failed: false, text: t("settings.businessHours.saved") });
      router.refresh();
    } else
      setNotice({
        failed: true,
        text: result?.status === "error" ? result.message : t("settings.saveError"),
      });
  }

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      {unsaved.dialog}
      <CompanyTabs orgSlug={orgSlug} active="Business hours" />
      <form
        aria-label={copy("Business hours")}
        className="flex max-w-xl flex-col gap-4 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <h2 className="text-xl font-semibold text-text">{copy("Business hours")}</h2>
        <p className="text-sm text-text-muted">{t("settings.businessHours.help")}</p>
        {hours ? null : (
          <p className="rounded-md border border-border bg-accent-yellow/10 p-3 text-sm">
            {t("settings.businessHours.unset")}
          </p>
        )}
        <WorkWeekFields
          value={draft}
          onChange={(next) => {
            setNotice(null);
            setDraft(next);
          }}
        />
        {notice ? (
          <p
            role={notice.failed ? "alert" : "status"}
            className={`text-sm ${notice.failed ? "text-danger" : "text-text-muted"}`}
          >
            {notice.text}
          </p>
        ) : null}
        <div>
          <Button type="submit" isPending={pending}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </div>
  );
}
