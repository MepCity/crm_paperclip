"use client";

import type { DefinitionResult } from "@crm/core/definitions";
import { formatDateTime } from "@crm/core/format";
import type {
  ReportFrequency,
  ReportSchedule,
  ReportScheduleInput,
} from "@crm/core/report-schedules";
import { useEffect, useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";

export interface ReportScheduleActions {
  schedule(id: string): Promise<DefinitionResult<ReportSchedule | null>>;
  saveSchedule(
    id: string,
    input: ReportScheduleInput,
  ): Promise<DefinitionResult<ReportSchedule | null>>;
  removeSchedule(id: string): Promise<DefinitionResult<null>>;
}

const DEFAULT: ReportScheduleInput = {
  frequency: "weekly",
  time: "09:00",
  weekday: 1,
  monthDay: 1,
  recipients: [],
  active: true,
};

type Setters = {
  setStored: (value: ReportSchedule | null) => void;
  setDraft: (value: ReportScheduleInput) => void;
  setRecipients: (value: string) => void;
};
const showIn = (set: Setters, schedule: ReportSchedule | null) => {
  set.setStored(schedule);
  set.setDraft(schedule ? { ...DEFAULT, ...schedule } : DEFAULT);
  set.setRecipients(schedule ? schedule.recipients.join(", ") : "");
};

export function ReportScheduleDialog({
  reportId,
  isOpen,
  onClose,
  actions,
}: {
  reportId: string;
  isOpen: boolean;
  onClose: () => void;
  actions: ReportScheduleActions;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const [stored, setStored] = useState<ReportSchedule | null>(null);
  const [draft, setDraft] = useState<ReportScheduleInput>(DEFAULT);
  const [recipients, setRecipients] = useState("");
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (schedule: ReportSchedule | null) =>
    showIn({ setStored, setDraft, setRecipients }, schedule);

  useEffect(() => {
    if (!isOpen) return;
    setMessage(null);
    void actions.schedule(reportId).then((result) => {
      if (result.ok) showIn({ setStored, setDraft, setRecipients }, result.value);
    });
  }, [isOpen, reportId, actions]);

  async function save() {
    setBusy(true);
    const result = await actions.saveSchedule(reportId, {
      ...draft,
      recipients: recipients.split(/[,;\s]+/).filter(Boolean),
    });
    setBusy(false);
    if (result.ok) {
      show(result.value);
      setMessage({ error: false, text: t("reports.scheduleSaved") });
    } else
      setMessage({
        error: true,
        text: t(
          result.error.code === "validation" ? "reports.scheduleInvalid" : "reports.actionError",
        ),
      });
  }

  async function remove() {
    setBusy(true);
    const result = await actions.removeSchedule(reportId);
    setBusy(false);
    if (result.ok) {
      show(null);
      setMessage({ error: false, text: t("reports.scheduleRemoved") });
    } else setMessage({ error: true, text: t("reports.actionError") });
  }

  const weekdays = Array.from({ length: 7 }, (_, day) => ({
    id: String(day),
    name: new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-US", {
      weekday: "long",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2026, 0, 4 + day))),
  }));
  const runText = (run: ReportSchedule["runs"][number]) => {
    const time = formatDateTime(run.dueAt, format);
    if (run.outcome === "sent") return t("reports.runSent", { time });
    if (run.outcome === "failed") return t("reports.runFailed", { time });
    return t("reports.runNotSent", { time });
  };

  return (
    <ModalOverlay
      isOpen={isOpen}
      isDismissable={!busy}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-full max-w-lg rounded-lg border border-border bg-surface p-6 shadow-lg outline-none">
        <Dialog className="flex flex-col gap-4 outline-none" data-testid="report-schedule">
          <Heading slot="title" className="text-lg font-semibold text-text">
            {t("reports.scheduleTitle")}
          </Heading>
          <p className="text-sm text-text-muted">{t("reports.scheduleHint")}</p>
          <Select
            label={t("reports.frequency")}
            items={(["daily", "weekly", "monthly"] as const).map((id) => ({
              id,
              name: t(`reports.${id}`),
            }))}
            selectedKey={draft.frequency}
            onSelectionChange={(key) =>
              setDraft({ ...draft, frequency: String(key) as ReportFrequency })
            }
          >
            {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
          </Select>
          {draft.frequency === "weekly" ? (
            <Select
              label={t("reports.weekday")}
              items={weekdays}
              selectedKey={String(draft.weekday ?? 1)}
              onSelectionChange={(key) => setDraft({ ...draft, weekday: Number(key) })}
            >
              {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
            </Select>
          ) : null}
          {draft.frequency === "monthly" ? (
            <Select
              label={t("reports.monthDay")}
              items={Array.from({ length: 31 }, (_, i) => ({
                id: String(i + 1),
                name: String(i + 1),
              }))}
              selectedKey={String(draft.monthDay ?? 1)}
              onSelectionChange={(key) => setDraft({ ...draft, monthDay: Number(key) })}
            >
              {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
            </Select>
          ) : null}
          <TextField
            label={t("reports.scheduleTime")}
            value={draft.time}
            onChange={(time) => setDraft({ ...draft, time })}
          />
          <TextField label={t("reports.recipients")} value={recipients} onChange={setRecipients} />
          <Checkbox
            label={t("reports.scheduleActive")}
            isSelected={draft.active}
            onChange={(active) => setDraft({ ...draft, active })}
          />
          {message ? (
            <p
              role={message.error ? "alert" : "status"}
              className={message.error ? "text-sm text-danger" : "text-sm"}
            >
              {message.text}
            </p>
          ) : null}
          {stored ? (
            <section aria-label={t("reports.lastRuns")} className="text-sm">
              {stored.nextRunAt ? (
                <p>{t("reports.nextRun", { time: formatDateTime(stored.nextRunAt, format) })}</p>
              ) : null}
              <h3 className="mt-2 font-semibold">{t("reports.lastRuns")}</h3>
              {stored.runs.length === 0 ? (
                <p className="text-text-muted">{t("reports.noRuns")}</p>
              ) : (
                <ul>
                  {stored.runs.map((run) => (
                    <li key={run.dueAt}>{runText(run)}</li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
          <div className="flex justify-between gap-2">
            {stored ? (
              <Button variant="ghost" isDisabled={busy} onPress={() => void remove()}>
                {t("reports.removeSchedule")}
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="secondary" isDisabled={busy} onPress={onClose}>
                {t("common.actions.close")}
              </Button>
              <Button variant="primary" isDisabled={busy} onPress={() => void save()}>
                {t("reports.saveSchedule")}
              </Button>
            </div>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
