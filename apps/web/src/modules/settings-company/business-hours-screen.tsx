"use client";

import type { BusinessHours, Shift } from "@crm/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { leaveOpenForms } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import { DEFAULT_CALENDAR_PREFERENCES } from "@/modules/calendar/calendar-model";
import {
  DAY_ORDER,
  isWorkWeek,
  WorkTimesFields,
  WorkWeekFields,
} from "@/modules/calendar/work-week-fields";
import { DeleteDialog, EntryForm } from "./calendar-actions";
import { CompanyTabs } from "./company-tabs";

type ShiftDraft = Omit<Shift, "id"> & { id?: string };
export interface BusinessHoursActions {
  save(hours: BusinessHours): Promise<ActionState>;
  saveShift(shift: ShiftDraft): Promise<ActionState>;
  removeShift(id: string): Promise<ActionState>;
}

const { weekStartsOn, workDays, workStart, workEnd } = DEFAULT_CALENDAR_PREFERENCES;
const SUGGESTED = { weekStartsOn, workDays: [...workDays], workStart, workEnd };

export function BusinessHoursScreen({
  orgSlug,
  hours,
  shifts,
  people,
  actions,
}: {
  orgSlug: string;
  /** Null until the organization has set them. */
  hours: BusinessHours | null;
  shifts: readonly Shift[];
  people: readonly { id: string; name: string }[];
  actions: BusinessHoursActions;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const router = useRouter();
  const { language, locale } = useFormat();
  const [editing, setEditing] = useState(false);
  const [shift, setShift] = useState<ShiftDraft | null>(null);
  const [deleting, setDeleting] = useState<Shift | null>(null);
  const dayName = (day: number) =>
    new Date(Date.UTC(1970, 0, 4 + day)).toLocaleDateString(language ?? locale, {
      weekday: "long",
      timeZone: "UTC",
    });
  const daysText = (days: readonly number[]) =>
    DAY_ORDER.filter((day) => days.includes(day))
      .map(dayName)
      .join(", ");
  const timesText = (times: Pick<Shift, "workStart" | "workEnd">) =>
    `${times.workStart} – ${times.workEnd}`;
  const invalid = (draft: Pick<Shift, "workDays" | "workStart" | "workEnd">) =>
    isWorkWeek(draft) ? null : t("modules.calendar.settingsInvalid");
  const closed = hours ? daysText(DAY_ORDER.filter((day) => !hours.workDays.includes(day))) : "";

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      <CompanyTabs orgSlug={orgSlug} active="Business hours" />
      <section aria-label={copy("Business hours")} className="flex flex-col items-start gap-4 p-6">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-semibold text-text">{copy("Business hours")}</h2>
          {hours && !editing ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("settings.businessHours.edit")}
              onPress={() => leaveOpenForms(() => setEditing(true))}
            >
              <Icons.fieldEdit aria-hidden className="size-4" />
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-text-muted">{t("settings.businessHours.help")}</p>
        {editing ? (
          <EntryForm<BusinessHours>
            label={copy("Business hours")}
            initial={hours ?? SUGGESTED}
            check={invalid}
            onSave={actions.save}
            onClose={(saved) => {
              setEditing(false);
              if (saved) router.refresh();
            }}
          >
            {({ draft, set, error }) => (
              <>
                <WorkWeekFields value={draft} onChange={set} />
                {error("workStart") ? (
                  <p className="text-sm text-danger">{error("workStart")}</p>
                ) : null}
              </>
            )}
          </EntryForm>
        ) : hours ? (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-8 gap-y-3 text-md">
            {[
              [t("settings.businessHours.weekStart"), dayName(hours.weekStartsOn)],
              [t("settings.businessHours.workingDays"), daysText(hours.workDays)],
              [t("settings.businessHours.workingHours"), timesText(hours)],
              [t("settings.businessHours.closed"), closed || t("settings.businessHours.never")],
            ].map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-text-muted">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <>
            <p className="rounded-md border border-border bg-accent-yellow/10 p-3 text-sm">
              {t("settings.businessHours.unset")}
            </p>
            <Button onPress={() => setEditing(true)}>
              {t("settings.businessHours.configure")}
            </Button>
          </>
        )}
      </section>
      {hours ? (
        <section
          aria-label={t("settings.shifts.title")}
          className="flex flex-col items-start gap-4 border-t border-border p-6"
        >
          <h2 className="text-xl font-semibold text-text">{t("settings.shifts.title")}</h2>
          <p className="text-sm text-text-muted">{t("settings.shifts.help")}</p>
          {shifts.length ? (
            <div className="w-full max-w-5xl overflow-x-auto">
              <table className="w-full text-left text-md">
                <thead className="border-b border-border text-sm text-text-muted">
                  <tr>
                    {(["name", "days", "hours", "people"] as const).map((column) => (
                      <th key={column} className="py-2 pr-4 font-normal">
                        {t(`settings.shifts.${column}`)}
                      </th>
                    ))}
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {shifts.map((item) => (
                    <tr key={item.id} className="border-b border-border align-top">
                      <td className="py-3 pr-4">{item.name}</td>
                      <td className="py-3 pr-4">{daysText(item.workDays)}</td>
                      <td className="py-3 pr-4 whitespace-nowrap">{timesText(item)}</td>
                      <td className="py-3 pr-4">
                        {people
                          .flatMap(({ id, name }) => (item.userIds.includes(id) ? [name] : []))
                          .join(", ") || "—"}
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("settings.shifts.edit", { name: item.name })}
                          onPress={() => leaveOpenForms(() => setShift(item))}
                        >
                          {t("common.actions.edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("settings.shifts.remove", { name: item.name })}
                          onPress={() => setDeleting(item)}
                        >
                          {t("common.actions.delete")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-md">{t("settings.shifts.none")}</p>
          )}
          {shift ? (
            <EntryForm<ShiftDraft>
              key={shift.id ?? "new"}
              label={
                shift.id
                  ? t("settings.shifts.edit", { name: shift.name })
                  : t("settings.shifts.add")
              }
              initial={shift}
              check={invalid}
              onSave={actions.saveShift}
              onClose={(saved) => {
                setShift(null);
                if (saved) router.refresh();
              }}
            >
              {({ draft, set, error }) => (
                <>
                  <TextField
                    label={t("settings.shifts.name")}
                    value={draft.name}
                    maxLength={100}
                    validationBehavior="aria"
                    isInvalid={Boolean(error("name"))}
                    errorMessage={error("name")}
                    onChange={(name) => set({ name })}
                  />
                  <WorkTimesFields value={draft} onChange={set} />
                  {error("workDays") ? (
                    <p className="text-sm text-danger">{error("workDays")}</p>
                  ) : null}
                  <MultiSelect
                    variant="users"
                    showLabel
                    label={t("settings.shifts.people")}
                    placeholder={t("settings.shifts.choosePeople")}
                    // A person has one shift; those of another are not offered.
                    options={people.flatMap(({ id, name }) =>
                      shifts.some((other) => other.id !== draft.id && other.userIds.includes(id))
                        ? []
                        : [{ id, label: name }],
                    )}
                    value={draft.userIds}
                    onChange={(userIds) => set({ userIds })}
                    {...(error("userIds") ? { errorMessage: error("userIds") as string } : {})}
                  />
                </>
              )}
            </EntryForm>
          ) : (
            <Button
              onPress={() => {
                const { workDays, workStart, workEnd } = hours;
                leaveOpenForms(() =>
                  setShift({ name: "", workDays, workStart, workEnd, userIds: [] }),
                );
              }}
            >
              {t("settings.shifts.add")}
            </Button>
          )}
        </section>
      ) : null}
      {deleting ? (
        <DeleteDialog
          title={t("settings.shifts.remove", { name: deleting.name })}
          message={t("settings.shifts.removeMessage")}
          onDelete={() => actions.removeShift(deleting.id)}
          onClose={(deleted) => {
            setDeleting(null);
            if (deleted) router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
