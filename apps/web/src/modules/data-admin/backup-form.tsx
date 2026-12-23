"use client";

import {
  type BackupFrequency,
  type BackupScheduleInput,
  LAST_WEEK,
} from "@crm/core/data-admin/schedule";
import { zonedDay } from "@crm/core/format";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";

type Kind = "biweekly" | "monthly" | "weekly" | "now";
const KINDS = ["biweekly", "monthly", "weekly", "now"] as const;
const WEEKS = [1, 2, 3, 4, LAST_WEEK] as const;

/** Names of the days, Sunday first, as the reference orders them. */
export function useDayNames(): string[] {
  const { language } = useFormat();
  const names = new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-US", {
    weekday: "long",
    timeZone: "UTC",
  });
  // 3 January 2027 is a Sunday.
  return Array.from({ length: 7 }, (_, day) => names.format(new Date(Date.UTC(2027, 0, 3 + day))));
}

export function useScheduleText() {
  const t = useUiTranslations();
  const days = useDayNames();
  return ({ frequency, weekday, monthDay, monthWeek }: BackupScheduleInput): string => {
    const day = days[weekday ?? 0] ?? "";
    if (frequency === "monthly_date")
      return t("dataAdmin.backup.dateHint", { date: monthDay ?? 1 });
    if (frequency === "weekly") return t("dataAdmin.backup.weeklyHint", { day });
    if (frequency === "biweekly") return t("dataAdmin.backup.biweeklyHint", { day });
    const week = t(`dataAdmin.backup.week${(monthWeek ?? 1) as 1 | 2 | 3 | 4 | 5}`);
    return t("dataAdmin.backup.dayHint", { week: week.toLocaleLowerCase(), day });
  };
}

export function BackupForm({
  current,
  pending,
  canStartNow,
  onSchedule,
  onStart,
  onCancel,
}: {
  current: BackupScheduleInput | null;
  pending: boolean;
  /** False while a backup is being prepared. */
  canStartNow: boolean;
  onSchedule: (input: BackupScheduleInput) => void;
  onStart: () => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const days = useDayNames();
  const describe = useScheduleText();
  const today = new Date(`${zonedDay(new Date(), timeZone)}T00:00:00Z`);
  const [kind, setKind] = useState<Kind>(
    !current
      ? "biweekly"
      : current.frequency === "biweekly" || current.frequency === "weekly"
        ? current.frequency
        : "monthly",
  );
  const [byDay, setByDay] = useState(current?.frequency === "monthly_weekday");
  const [weekday, setWeekday] = useState(current?.weekday ?? today.getUTCDay());
  const [monthDay, setMonthDay] = useState(current?.monthDay ?? today.getUTCDate());
  const [monthWeek, setMonthWeek] = useState(current?.monthWeek ?? 1);

  const frequency: BackupFrequency =
    kind === "monthly" ? (byDay ? "monthly_weekday" : "monthly_date") : (kind as BackupFrequency);
  const byDate = frequency === "monthly_date";
  const input: BackupScheduleInput = {
    frequency,
    weekday: byDate ? null : weekday,
    monthDay: byDate ? monthDay : null,
    monthWeek: frequency === "monthly_weekday" ? monthWeek : null,
  };
  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-lg font-semibold text-text">{t("dataAdmin.backup.choose")}</h3>
      <RadioGroup
        label={t("dataAdmin.backup.kind")}
        value={kind}
        onChange={(value) => setKind(value as Kind)}
        options={KINDS.map((value) => ({ value, label: t(`dataAdmin.backup.${value}`) }))}
      />
      {kind === "monthly" && (
        <RadioGroup
          label={t("dataAdmin.backup.monthlyBy")}
          orientation="horizontal"
          value={byDay ? "day" : "date"}
          onChange={(value) => setByDay(value === "day")}
          options={[
            { value: "date", label: t("dataAdmin.backup.byDate") },
            { value: "day", label: t("dataAdmin.backup.byDay") },
          ]}
        />
      )}
      {kind !== "now" && (
        <div className="flex flex-wrap items-end gap-4">
          {frequency === "monthly_weekday" && (
            <div className="w-40">
              <Select
                label={t("dataAdmin.backup.week")}
                items={WEEKS.map((id) => ({ id, name: t(`dataAdmin.backup.week${id}`) }))}
                selectedKey={monthWeek}
                onSelectionChange={(key) => setMonthWeek(Number(key))}
              >
                {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
              </Select>
            </div>
          )}
          {byDate ? (
            <div className="w-40">
              <Select
                label={t("dataAdmin.backup.date")}
                items={Array.from({ length: 31 }, (_, index) => ({ id: index + 1 }))}
                selectedKey={monthDay}
                onSelectionChange={(key) => setMonthDay(Number(key))}
              >
                {(item) => (
                  <SelectItem id={item.id} textValue={String(item.id)}>
                    {item.id}
                  </SelectItem>
                )}
              </Select>
            </div>
          ) : (
            <RadioGroup
              label={t("dataAdmin.backup.day")}
              orientation="horizontal"
              appearance="buttons"
              value={String(weekday)}
              onChange={(value) => setWeekday(Number(value))}
              options={days.map((label, day) => ({ value: String(day), label }))}
            />
          )}
        </div>
      )}
      <p className="text-sm text-text-muted">
        {kind === "now" ? t("dataAdmin.backup.nowHint") : describe(input)}
      </p>
      <div className="flex gap-3">
        <Button
          isPending={pending}
          isDisabled={kind === "now" && !canStartNow}
          onPress={() => (kind === "now" ? onStart() : onSchedule(input))}
        >
          {t(kind === "now" ? "dataAdmin.backup.start" : "dataAdmin.backup.done")}
        </Button>
        <Button variant="secondary" isDisabled={pending} onPress={onCancel}>
          {t("dataAdmin.backup.cancel")}
        </Button>
      </div>
    </div>
  );
}
