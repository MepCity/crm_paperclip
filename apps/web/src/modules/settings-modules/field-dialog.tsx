"use client";

import type { CustomizationField, LayoutDefinition } from "@crm/core/customization";
import { MAX_RADIO_OPTIONS } from "@crm/core/customization/field-types";
import { AUTO_NUMBER_TOKENS, autoNumberText, NO_SUBFORM_MODULES } from "@crm/core/records";
import { useId, useState } from "react";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { FieldInput } from "@/components/records/form/field-input";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useFormat } from "@/lib/format-context";
import { useMadeModules, useOffered, useOpenModules } from "@/lib/made-modules-context";
import { FieldSource } from "../global-sets/field-source";
import type { SetChoice } from "../global-sets/set-draft";
import {
  changesOf,
  defaultValueField,
  draftError,
  FIELD_KINDS,
  type FieldDraft,
  type FieldKind,
  type RelatedModule,
  settingsOf,
  withKind,
} from "./field-draft";
import { fieldSections } from "./fields-api";
import { SETTINGS_MODULES } from "./fields-model";
import { FormulaEditor } from "./formula-editor";
import { MaxFilesSelect } from "./max-files-select";
import { OptionsEditor } from "./options-editor";
import { RollupEditor } from "./rollup-editor";
import { SubformEditor } from "./subform-editor";

const input = "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm";
const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";

/** Creates or edits one field. The caller sends the change and says whether it was accepted. */
export function FieldDialog({
  module,
  draft,
  onChange,
  fields,
  related: allRelated = [],
  users,
  sets = [],
  health,
  layout,
  busy,
  failure,
  onSave,
  onChooseSet,
  onSaveAsSet,
  onRefresh,
  onClose,
  fixedKind = false,
  applyDraft = false,
}: {
  module: string;
  draft: FieldDraft;
  onChange: (draft: FieldDraft) => void;
  fields: readonly CustomizationField[];
  related?: readonly RelatedModule[];
  users?: readonly ValueUser[];
  /** The global sets a pick list can take its values from. */
  sets?: readonly SetChoice[];
  /** Offers the mark for personal health data. */
  health?: boolean;
  layout: LayoutDefinition;
  busy: boolean;
  failure: { stale: boolean; message: string } | null;
  onSave: () => void;
  /** Takes the values from the set, or from the field itself again. */
  onChooseSet?: (set: SetChoice | undefined) => void;
  onSaveAsSet?: (name: string) => void;
  onRefresh: () => void;
  onClose: () => void;
  fixedKind?: boolean;
  applyDraft?: boolean;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const offered = useOffered();
  const made = useMadeModules()
    .map(({ apiName }) => apiName)
    .filter(offered);
  const own = useOpenModules(Object.values(SETTINGS_MODULES));
  // A field that exists keeps the module it reads.
  const related = draft.field ? allRelated : allRelated.filter((item) => offered(item.module));
  const display = useMetadataDisplayAdapter();
  const titleId = useId();
  const { timeZone } = useFormat();
  const [checked, setChecked] = useState(false);
  const settings = settingsOf(draft.kind, draft.field);
  const text = (key: string, values?: Record<string, string | number>) =>
    t(`settings.fieldEditor.${key}` as MessageKey, values);
  const set = (change: Partial<FieldDraft>) => onChange({ ...draft, ...change });

  const invalid =
    draftError(draft, fields, module, related) ??
    (settings.required && draft.required && !draft.section
      ? { key: "settings.fieldEditor.errors.requiredUnused" as MessageKey }
      : null);
  const column = invalid && "column" in invalid ? `${invalid.column}: ` : "";
  const message = failure
    ? failure.stale
      ? text("errors.stale")
      : failure.message || text("errors.save")
    : checked && invalid
      ? column + t(invalid.key, "values" in invalid ? invalid.values : undefined)
      : null;

  const check = (
    name: "required" | "readOnly" | "unique" | "quickCreate" | "health" | "onCreation" | "renumber",
    label: string,
  ) => (
    <label className="flex items-center gap-2 text-sm text-text">
      <input
        type="checkbox"
        checked={draft[name]}
        onChange={(event) => set({ [name]: event.target.checked })}
      />
      {label}
    </label>
  );
  const entry = (
    name:
      | "label"
      | "relatedLabel"
      | "tooltip"
      | "maxLength"
      | "decimals"
      | "prefix"
      | "start"
      | "suffix",
    limit?: number,
    numeric = false,
  ) => (
    <label className="block text-sm text-text">
      {text(name)}
      <input
        value={draft[name]}
        maxLength={limit}
        inputMode={numeric ? "numeric" : undefined}
        onChange={(event) => set({ [name]: event.target.value })}
        className={input}
      />
    </label>
  );

  const pick = <Name extends "radioStyle" | "radioShow">(
    name: Name,
    values: readonly FieldDraft[Name][],
  ) => (
    <label className="block text-sm text-text">
      {text(name)}
      <select
        value={draft[name]}
        onChange={(event) => set({ [name]: event.target.value })}
        className={input}
      >
        {values.map((value) => (
          <option key={value} value={value}>
            {text(`${name}s.${value}`)}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      panelStyle={{ width: settings.subform ? "52rem" : "36rem", maxWidth: "100vw" }}
      aria-labelledby={titleId}
    >
      <form
        className="flex max-h-[85vh] flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(true);
          if (!invalid && !busy) onSave();
        }}
      >
        <h2 id={titleId} className="px-5 pt-5 pb-3 text-base font-semibold text-text">
          {draft.field
            ? text("edit", { field: display.getFieldLabel(module, draft.field) })
            : text("new")}
        </h2>
        <div className="flex flex-col gap-3 overflow-y-auto px-5 pb-4">
          {draft.field || fixedKind ? (
            <p className="text-sm text-text-muted">
              {text("type")}: {copyKind(text, draft.kind) ?? draft.field?.dataType}
            </p>
          ) : (
            <label className="block text-sm text-text">
              {text("type")}
              <select
                value={draft.kind}
                onChange={(event) => onChange(withKind(draft, event.target.value as FieldKind))}
                className={input}
              >
                {FIELD_KINDS.filter(
                  (kind) =>
                    (kind !== "rollup" || related.length) &&
                    (kind !== "subform" || !NO_SUBFORM_MODULES.has(module)),
                ).map((kind) => (
                  <option key={kind} value={kind}>
                    {text(`kinds.${kind}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {entry("label", 100)}
          <label className="block text-sm text-text">
            {text("section")}
            <select
              value={draft.section}
              onChange={(event) => set({ section: event.target.value })}
              className={input}
            >
              {fieldSections(layout).map((section) => (
                <option key={section.id} value={section.id}>
                  {display.getLayoutSectionLabel(module, section.label)}
                </option>
              ))}
              <option value="">{text("unused")}</option>
            </select>
          </label>
          {settings.target && !draft.field ? (
            <label className="block text-sm text-text">
              {text("target")}
              <select
                value={draft.target}
                onChange={(event) => set({ target: event.target.value })}
                className={input}
              >
                {[
                  ...Object.entries(SETTINGS_MODULES).filter(([, name]) => own.includes(name)),
                  ...made.map((name) => [name, name]),
                ].map(([label = "", name]) => (
                  <option key={name} value={name}>
                    {copy(label)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {settings.relatedLabel ? entry("relatedLabel", 100) : null}
          {settings.maxLength ? entry("maxLength", 5, true) : null}
          {settings.decimals ? entry("decimals", 1, true) : null}
          <MaxFilesSelect draft={draft} onChange={set} text={text} />
          {settings.autoNumber ? (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-3 gap-3">
                {entry("prefix", 50)}
                {entry("start", 9, true)}
                {entry("suffix", 50)}
              </div>
              <p className="text-sm text-text-muted">
                {text("numberDates", { tokens: AUTO_NUMBER_TOKENS.join(" ") })}
              </p>
              <p className="text-sm text-text">
                {text("preview")}:{" "}
                <output>{autoNumberText(draft, draft.start.trim(), new Date(), timeZone)}</output>
              </p>
              {check("renumber", text("renumber"))}
            </div>
          ) : null}
          {settings.formula ? (
            <FormulaEditor
              module={module}
              draft={draft}
              onChange={set}
              fields={fields}
              text={text}
              decimals={entry("decimals", 1, true)}
            />
          ) : null}
          {settings.rollup ? (
            <RollupEditor
              draft={draft}
              onChange={set}
              related={related}
              users={users}
              text={text}
              decimals={entry("decimals", 1, true)}
            />
          ) : null}
          {settings.subform ? (
            <SubformEditor
              module={module}
              draft={draft.subform}
              existing={Boolean(draft.field)}
              onChange={(subform) => set({ subform })}
              text={text}
            />
          ) : null}
          {settings.radio ? (
            <div className="grid grid-cols-2 gap-3">
              {pick("radioStyle", ["radio", "group"])}
              {pick("radioShow", ["all", "selected"])}
            </div>
          ) : null}
          {settings.stageOptions ? (
            <p className="text-sm text-text-muted">{text("stageOptions")}</p>
          ) : null}
          {settings.globalSet && onChooseSet ? (
            <FieldSource
              draft={draft}
              sets={sets}
              changedOptions={
                draft.field !== undefined && "picklist" in changesOf(draft, draft.field)
              }
              busy={busy}
              onChoose={onChooseSet}
              onReplace={(replace) => set({ replace })}
              onSaveAsSet={
                onSaveAsSet &&
                ((name) => {
                  if (applyDraft && invalid) {
                    setChecked(true);
                    return;
                  }
                  onSaveAsSet(name);
                })
              }
            />
          ) : null}
          {settings.options && !draft.globalSet ? (
            <OptionsEditor
              options={draft.options}
              onChange={(options) => set({ options })}
              text={text}
              maxOptions={settings.radio ? MAX_RADIO_OPTIONS : undefined}
            />
          ) : null}
          {settings.defaultValue ? (
            <div className="flex flex-col gap-2">
              {draft.onCreation ? null : (
                <FieldInput
                  field={defaultValueField(draft, text("defaultValue"))}
                  value={draft.defaultValue}
                  onChange={(defaultValue) => set({ defaultValue })}
                />
              )}
              {settings.onCreation
                ? check("onCreation", text(draft.kind === "date" ? "onCreationDay" : "onCreation"))
                : null}
            </div>
          ) : null}
          {entry("tooltip", 255)}
          <div className="grid grid-cols-2 gap-2">
            {settings.required ? check("required", text("required")) : null}
            {settings.readOnly ? check("readOnly", text("readOnly")) : null}
            {settings.unique ? check("unique", text("unique")) : null}
            {settings.quickCreate ? check("quickCreate", text("quickCreate")) : null}
            {health && settings.health ? check("health", text("health")) : null}
          </div>
        </div>
        <div className="border-t border-border px-5 py-4">
          {message ? (
            <p role="alert" className="mb-3 text-sm text-error">
              {message}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {failure?.stale ? (
              <button type="button" className={button} onClick={onRefresh}>
                {text("refresh")}
              </button>
            ) : null}
            <button type="button" className={button} onClick={onClose} disabled={busy}>
              {t("common.actions.cancel")}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-primary px-4 py-1 text-sm font-semibold text-primary-text disabled:opacity-60"
            >
              {applyDraft ? t("settings.layoutEditor.applyProperties") : t("common.actions.save")}
            </button>
          </div>
        </div>
      </form>
    </TopAlignedModal>
  );
}

const copyKind = (text: (key: string) => string, kind: string) =>
  (FIELD_KINDS as readonly string[]).includes(kind) ? text(`kinds.${kind}`) : null;
