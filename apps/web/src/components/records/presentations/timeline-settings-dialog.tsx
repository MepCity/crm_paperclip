"use client";

import type { FieldDefinition } from "@crm/core/records";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import type { TimelineUnit } from "./timeline-scale";

/** Fields of a bar besides the record's name; the owner is always drawn last. */
const MAX_FIELDS = 3;

export interface TimelineSettings {
  start: string;
  end: string;
  workingDaysOnly: boolean;
  /** Empty: by whether the record is over, running or still to come. */
  colorBy: string;
  fields: readonly string[];
  groupBy: string;
  unit: TimelineUnit;
}

export function TimelineSettingsDialog({
  fields,
  linkField,
  linkFieldLabel,
  initial,
  onSave,
  onCancel,
}: {
  fields: readonly FieldDefinition[];
  linkField: string;
  linkFieldLabel: string;
  initial: TimelineSettings;
  onSave: (settings: TimelineSettings) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const patch = (next: Partial<TimelineSettings>) => setDraft({ ...draft, ...next });
  const visible = fields.filter((field) => field.views.view);
  const dates = visible.filter((field) => ["date", "datetime"].includes(field.dataType));
  const colored = visible.filter(
    (field) => field.dataType === "picklist" && field.picklist?.some((option) => option.color),
  );
  const shown = visible.filter(
    (field) =>
      field.apiName !== linkField &&
      !["ownerlookup", "subform", "textarea", "profileimage"].includes(field.dataType),
  );
  const same = draft.start === draft.end;
  const row = (
    key: string,
    label: string,
    value: string,
    options: readonly FieldDefinition[],
    onChange: (value: string) => void,
    empty?: string,
  ) => (
    <label key={key} className="flex items-center gap-4">
      <span className="w-40 text-right text-text-muted">{label}</span>
      <select
        className={`${controlClass} min-w-0 flex-1`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {empty === undefined ? null : <option value="">{empty}</option>}
        {options.map((field) => (
          <option key={field.apiName} value={field.apiName}>
            {field.label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      aria-labelledby={id}
      panelStyle={{ width: 560 }}
    >
      <form
        className="flex flex-col gap-4 p-6 text-md"
        onSubmit={(event) => {
          event.preventDefault();
          if (!same) onSave(draft);
        }}
      >
        <h2 id={id} className="text-lg font-semibold">
          {t("records.timelineView.settings")}
        </h2>
        {row("start", t("records.timelineView.start"), draft.start, dates, (start) =>
          patch({ start }),
        )}
        {row("end", t("records.timelineView.end"), draft.end, dates, (end) => patch({ end }))}
        {same ? (
          <p role="alert" className="text-sm text-danger">
            {t("records.timelineView.sameDates")}
          </p>
        ) : null}
        <fieldset className="flex items-center gap-4">
          <legend className="float-left w-40 text-right text-text-muted">
            {t("records.timelineView.visibility")}
          </legend>
          {([false, true] as const).map((working) => (
            <label key={String(working)} className="inline-flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-days`}
                checked={draft.workingDaysOnly === working}
                onChange={() => patch({ workingDaysOnly: working })}
              />
              {t(working ? "records.timelineView.workingDays" : "records.timelineView.allDays")}
            </label>
          ))}
        </fieldset>
        {row(
          "color",
          t("records.timelineView.colorBy"),
          draft.colorBy,
          colored,
          (colorBy) => patch({ colorBy }),
          t("records.timelineView.defaultColors"),
        )}
        <p className="flex gap-4">
          <span className="w-40 text-right text-text-muted">
            {t("records.timelineView.fields")}
          </span>
          {linkFieldLabel}
        </p>
        {Array.from({ length: MAX_FIELDS }, (_, index) =>
          row(
            `field-${index}`,
            t("records.timelineView.field", { number: index + 2 }),
            draft.fields[index] ?? "",
            shown.filter(
              (field) =>
                field.apiName === draft.fields[index] || !draft.fields.includes(field.apiName),
            ),
            (name) => {
              const next = [...draft.fields];
              next[index] = name;
              patch({ fields: next.filter(Boolean) });
            },
            t("records.kanban.none"),
          ),
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" variant="primary" isDisabled={same}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
