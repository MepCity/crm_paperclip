"use client";

import type { FieldValue } from "@crm/core/records";
import { RecordChoice } from "@/components/ui/record-choice";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  REMINDER_CHANNELS,
  REMINDER_OFFSETS,
  reminderChannelOf,
  reminderCount,
  reminderOffsetOf,
  reminderValue,
} from "@/lib/records/reminder-options";
import { ReminderMailHint } from "./reminder-mail-hint";

/** Boxes for the host of a meeting: one reminder and a second one. */
const HOST_REMINDERS = 2;

export interface MeetingReminderInputProps {
  id: string;
  label: string;
  hideLabel?: boolean;
  /** The host gets two reminders with a channel each; participants get one and no choice. */
  host: boolean;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  disabled?: boolean;
  inline?: boolean;
}

/** Reminders of a meeting, each a time before its start. */
export function MeetingReminderInput({
  id,
  label,
  hideLabel,
  host,
  value,
  onChange,
  disabled,
  inline,
}: MeetingReminderInputProps) {
  const t = useUiTranslations();
  const count = reminderCount(value);
  const none = { value: null, label: t("records.reminders.none") };
  // A second box only after the first is in use; every stored reminder stays visible.
  const boxes = host ? Math.max(count, count > 0 ? HOST_REMINDERS : 1) : 1;
  const offsetsInUse = Array.from({ length: count }, (_, index) => reminderOffsetOf(value, index));
  const mails =
    host && offsetsInUse.some((_, index) => reminderChannelOf(value, index).includes("EMAIL"));
  const numbered = (text: string, index: number) =>
    index === 0 ? text : t("records.reminders.numbered", { label: text, number: index + 1 });
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {Array.from({ length: boxes }, (_, index) => {
        const offset = reminderOffsetOf(value, index);
        const channel = index < count ? reminderChannelOf(value, index) : host ? "POPUP" : "EMAIL";
        const offsets = REMINDER_OFFSETS.filter(
          (item) => item.id === offset || !offsetsInUse.includes(item.id),
        ).map((item) => ({ value: item.id as string, label: t(`records.reminders.${item.id}`) }));
        if (offset && !offsets.some((item) => item.value === offset))
          offsets.push({ value: offset, label: offset });
        const channels = REMINDER_CHANNELS.map((item) => ({
          value: item as string,
          label: t(`records.reminders.channels.${item}`),
        }));
        if (!channels.some((item) => item.value === channel))
          channels.push({ value: channel, label: channel });
        const boxId = index === 0 ? id : `${id}-${index + 1}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a box is its position in the list
          <div key={index} className="flex min-w-0 flex-col gap-1">
            <RecordChoice
              id={boxId}
              hideLabel={hideLabel || index > 0}
              label={numbered(label, index)}
              value={offset}
              onChange={(next) => onChange(reminderValue(next, channel, value, index))}
              options={[none, ...offsets]}
              disabled={disabled}
              inline={inline}
            />
            {host && (index === 0 || offset) ? (
              <RecordChoice
                id={`${boxId}-channel`}
                hideLabel
                label={numbered(t("records.reminders.channel"), index)}
                value={offset ? channel : null}
                onChange={(next) =>
                  onChange(
                    reminderValue(next ? (offset ?? "PT15M") : null, next ?? "", value, index),
                  )
                }
                options={[none, ...channels]}
                disabled={disabled}
                inline={inline}
              />
            ) : null}
          </div>
        );
      })}
      {mails ? <ReminderMailHint /> : null}
    </div>
  );
}
