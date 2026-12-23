"use client";

import { zonedDayRange } from "@crm/core/format";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { DateField } from "@/components/records/form/field-input";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUsers } from "@/lib/api/client/hooks";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { isCalendarDate } from "@/lib/records/calendar-date";
import { useDateMask } from "@/lib/records/use-date-mask";
import { PROCESS_MODULES } from "./modules";

/** What the approvals tab sends to the queue besides its tab and scope. */
export interface ApprovalQueueFilters {
  record?: string;
  process?: string;
  submitter?: string;
  owner?: string;
  module?: string;
  from?: string;
  to?: string;
}

interface Draft {
  record: string;
  process: string;
  submitter: string;
  owner: string;
  module: string;
  fromDay: string | null;
  toDay: string | null;
}

const EMPTY: Draft = {
  record: "",
  process: "",
  submitter: "",
  owner: "",
  module: "",
  fromDay: null,
  toDay: null,
};

/** Half an entry stays in the draft as typed; it must not be sent as "no day". */
const isDay = (value: string | null) => value === null || isCalendarDate(value);

/** Calendar days become the instants `[from, to)` of the viewer's time zone. */
export function draftToFilters(draft: Draft, timeZone: string): ApprovalQueueFilters {
  const { from, before } = zonedDayRange(
    draft.fromDay ?? undefined,
    draft.toDay ?? undefined,
    timeZone,
  );
  const filters: ApprovalQueueFilters = {};
  if (draft.record.trim()) filters.record = draft.record.trim();
  if (draft.process.trim()) filters.process = draft.process.trim();
  if (draft.submitter) filters.submitter = draft.submitter;
  if (draft.owner) filters.owner = draft.owner;
  if (draft.module) filters.module = draft.module;
  if (from) filters.from = from.toISOString();
  if (before) filters.to = before.toISOString();
  return filters;
}

/**
 * The left filter panel of the approvals tab (DAVRANISLAR §4): submitted on, record name,
 * module, record owner, approval process name and requester. The list changes on Apply, not on each key.
 */
export function ApprovalFilterPanel({
  timeZone,
  onApply,
}: {
  timeZone: string;
  onApply: (filters: ApprovalQueueFilters) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(PROCESS_MODULES);
  const { data: users = [] } = useUsers();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const mask = useDateMask().placeholder;
  const field = "flex flex-col gap-1 text-sm font-semibold text-text";

  return (
    <aside
      aria-label={t("approvals.jobs.filter.title")}
      className="flex w-[260px] shrink-0 flex-col gap-4 border-r border-border pr-5"
      data-testid="approval-filter-panel"
    >
      <h2 className="text-base font-semibold text-text">{t("approvals.jobs.filter.title")}</h2>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold text-text">
          {t("approvals.columns.submittedAt")}
        </legend>
        {(["from", "to"] as const).map((end) => {
          const day = draft[`${end}Day`];
          return (
            <DateField
              key={end}
              label={t(`approvals.jobs.filter.${end}`)}
              value={day ?? ""}
              isInvalid={!isDay(day)}
              errorMessage={
                isDay(day) ? undefined : t("approvals.jobs.filter.invalidDate", { mask })
              }
              onModelChange={(value) => set(`${end}Day`, value)}
            />
          );
        })}
      </fieldset>
      <label className={field}>
        {t("approvals.columns.record")}
        <input
          className={controlClass}
          value={draft.record}
          onChange={(event) => set("record", event.target.value)}
        />
      </label>
      <label className={field}>
        {t("approvals.columns.module")}
        <select
          className={controlClass}
          value={draft.module}
          onChange={(event) => set("module", event.target.value)}
        >
          <option value="">{t("approvals.allModules")}</option>
          {modules.map((module) => (
            <option key={module} value={module}>
              {display.getModulePlural(module)}
            </option>
          ))}
        </select>
      </label>
      <label className={field}>
        {t("approvals.jobs.filter.owner")}
        <select
          className={controlClass}
          value={draft.owner}
          onChange={(event) => set("owner", event.target.value)}
        >
          <option value="">{t("approvals.logs.allUsers")}</option>
          {users.map((user) => (
            <option key={user.userId} value={user.userId}>
              {user.name}
            </option>
          ))}
        </select>
      </label>
      <label className={field}>
        {t("approvals.jobs.filter.process")}
        <input
          className={controlClass}
          value={draft.process}
          onChange={(event) => set("process", event.target.value)}
        />
      </label>
      <label className={field}>
        {t("approvals.jobs.filter.requester")}
        <select
          className={controlClass}
          value={draft.submitter}
          onChange={(event) => set("submitter", event.target.value)}
        >
          <option value="">{t("approvals.logs.allUsers")}</option>
          {users.map((user) => (
            <option key={user.userId} value={user.userId}>
              {user.name}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-2">
        <Button
          variant="primary"
          isDisabled={!isDay(draft.fromDay) || !isDay(draft.toDay)}
          onPress={() => onApply(draftToFilters(draft, timeZone))}
        >
          {t("approvals.jobs.filter.apply")}
        </Button>
        <Button
          variant="secondary"
          onPress={() => {
            setDraft(EMPTY);
            onApply({});
          }}
        >
          {t("approvals.jobs.filter.clear")}
        </Button>
      </div>
    </aside>
  );
}
