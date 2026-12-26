"use client";

import { withoutNone } from "@crm/core/customization/global-sets";
import { useState } from "react";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { FieldDraft } from "../settings-modules/field-draft";
import { type SetChoice, shownName } from "./set-draft";
import { ValueReplacements } from "./value-replacements";

const control = "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm";
const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";
const PREVIEW = 12;

/** Where a pick list takes its values from: its own list or a global set. */
export function FieldSource({
  draft,
  sets,
  changedOptions,
  busy,
  onChoose,
  onReplace,
  onSaveAsSet,
}: {
  draft: FieldDraft;
  sets: readonly SetChoice[];
  /** The options are not the stored ones, which is what a set would be made from. */
  changedOptions: boolean;
  busy: boolean;
  onChoose: (set: SetChoice | undefined) => void;
  onReplace: (replace: Record<string, string>) => void;
  onSaveAsSet?: (name: string) => void;
}) {
  const t = useUiTranslations();
  const text = (key: string, values?: MessageValues) =>
    t(`settings.fieldEditor.globalSet.${key}` as MessageKey, values);
  const [name, setName] = useState<string | null>(null);
  const values = withoutNone(draft.setOptions).map(({ displayValue }) => displayValue);
  const shown = values.slice(0, PREVIEW).join(", ");
  return (
    <div className="flex flex-col gap-3 text-sm text-text">
      <label className="block">
        {text("source")}
        <select
          value={draft.globalSet}
          disabled={busy}
          className={control}
          onChange={(event) => onChoose(sets.find(({ id }) => id === event.target.value))}
        >
          <option value="">{text("ownValues")}</option>
          {sets.map((set) => (
            <option key={set.id} value={set.id}>
              {shownName(t, set)}
            </option>
          ))}
        </select>
      </label>
      {draft.globalSet ? (
        <p className="break-words text-text-muted">
          {values.length > PREVIEW
            ? text("setValuesMore", { values: shown, count: values.length - PREVIEW })
            : text("setValues", { values: shown })}
        </p>
      ) : null}
      {draft.join === null ? (
        <p role="status" className="text-text-muted">
          {text("mapLoading")}
        </p>
      ) : null}
      {draft.join?.length ? (
        <ValueReplacements
          message={text("mapTitle")}
          impacts={draft.join}
          options={withoutNone(draft.setOptions).map(({ storedValue, displayValue }) => ({
            id: storedValue,
            label: displayValue,
          }))}
          replace={draft.replace}
          onChange={onReplace}
        />
      ) : null}
      {onSaveAsSet &&
      draft.field &&
      !draft.globalSet &&
      !draft.field.globalSet &&
      !draft.field.readOnly ? (
        name === null ? (
          <div className="flex items-center gap-3">
            <button
              type="button"
              className={button}
              disabled={busy || changedOptions}
              onClick={() => setName(draft.field?.label ?? "")}
            >
              {text("saveAsSet")}
            </button>
            {changedOptions ? (
              <span className="text-text-muted">{text("setAfterSave")}</span>
            ) : null}
          </div>
        ) : (
          <div className="flex items-end gap-2">
            <label className="grow">
              {text("setName")}
              <input
                value={name}
                maxLength={100}
                className={control}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <button type="button" className={button} onClick={() => setName(null)}>
              {t("common.actions.cancel")}
            </button>
            <button
              type="button"
              className={button}
              disabled={busy || !name.trim()}
              onClick={() => onSaveAsSet(name.trim())}
            >
              {text("saveAsSet")}
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}
