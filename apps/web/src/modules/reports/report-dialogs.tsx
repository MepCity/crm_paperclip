"use client";

import { type FormEvent, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaDraft,
  EMPTY_CRITERIA,
  isDraftComplete,
  newRow,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import type { ReportDraftState } from "./report-draft";
import { builderError } from "./report-run";

const FIRST_ROW: CriteriaDraft = { ...EMPTY_CRITERIA, rows: [newRow(EMPTY_CRITERIA)] };

/** The conditions of the report, taken over together. */
export function ReportConditionsDialog({
  state,
  onClose,
  joinedPart = false,
}: {
  state: ReportDraftState;
  joinedPart?: boolean;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const stored = state.draft.criteria;
  const [draft, setDraft] = useState(stored && !stored.rows.length ? FIRST_ROW : stored);
  const [edited, setEdited] = useState(false);
  const changeCriteria = (next: CriteriaDraft) => {
    setEdited(true);
    setDraft(next);
  };
  const [viewId, setViewId] = useState(state.draft.quickViewId);
  const missingView = viewId && !state.views.some(({ id }) => id === viewId);
  return (
    <DialogFrame title={t("reports.builder.addFilter")} wide onClose={onClose}>
      {!joinedPart && (
        <label className="block space-y-1">
          <span className="block font-semibold">{t("reports.builder.quickViewFilter")}</span>
          <select
            className={`${controlClass} max-w-full`}
            value={viewId}
            onChange={(event) => setViewId(event.target.value)}
          >
            <option value="">{t("reports.builder.none")}</option>
            {missingView && <option value={viewId}>{t("reports.builder.viewUnavailable")}</option>}
            {state.views.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="space-y-1">
        <h3 className="font-semibold">{t("reports.builder.advancedFilter")}</h3>
        <p className="text-text-muted">{t("reports.builder.advancedFilterHint")}</p>
      </div>
      <div className="min-h-0 overflow-y-auto [&_fieldset>select:first-of-type]:min-w-0 [&_fieldset>select:first-of-type]:max-w-full [&_fieldset>select:first-of-type]:flex-[1_1_10rem]">
        {draft ? (
          <CriteriaEditor
            module={state.module}
            fields={state.fields}
            users={state.users}
            draft={draft}
            onChange={changeCriteria}
          />
        ) : (
          <div className="space-y-3">
            <p>{t("modules.definitionWrites.complexFilter")}</p>
            <Button variant="secondary" size="compact" onPress={() => changeCriteria(FIRST_ROW)}>
              {t("reports.builder.replaceFilters")}
            </Button>
          </div>
        )}
      </div>
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button
          isDisabled={edited && draft !== null && !isDraftComplete(draft, state.fields)}
          onPress={() => {
            state.update({ ...(edited ? { criteria: draft } : {}), quickViewId: viewId });
            onClose();
          }}
        >
          {t("common.actions.save")}
        </Button>
      </div>
    </DialogFrame>
  );
}

export interface ReportTexts {
  name: string;
  description: string;
  folder: string;
}

/** Name, description and folder, asked for when the report is saved. */
export function ReportSaveDialog({
  texts,
  folders,
  folderNeeded,
  busy,
  error,
  onSave,
  onClose,
}: {
  texts: ReportTexts;
  folders: readonly string[];
  /** A new report gets a folder; one that is edited may leave its folder. */
  folderNeeded: boolean;
  busy: boolean;
  error: string | null;
  onSave: (texts: ReportTexts) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState(texts.name);
  const [description, setDescription] = useState(texts.description);
  const [folder, setFolder] = useState(texts.folder);
  const [creating, setCreating] = useState(false);
  const known = [...new Set([...folders, texts.folder])].filter(Boolean);
  const options = [
    ...(folderNeeded ? [] : [{ id: "", label: t("reports.folders.other") }]),
    ...known.map((label) => ({ id: label, label })),
  ];
  const ready = !busy && name.trim() !== "" && (!folderNeeded || folder.trim() !== "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) onSave({ name, description, folder });
  };
  return (
    <DialogFrame title={t("reports.builder.saveTitle")} onClose={onClose}>
      <form className="space-y-4" onSubmit={submit}>
        <TextField
          label={t("modules.reports.reportName")}
          value={name}
          isRequired
          maxLength={255}
          autoFocus
          onChange={setName}
        />
        <TextField
          label={t("modules.reports.description")}
          value={description}
          maxLength={4000}
          onChange={setDescription}
        />
        {creating ? (
          <TextField
            label={t("reports.builder.folder")}
            value={folder}
            isRequired={folderNeeded}
            maxLength={100}
            autoFocus
            onChange={setFolder}
          />
        ) : (
          <SearchableSelect
            label={t("reports.builder.folder")}
            valueText={
              folder || t(folderNeeded ? "reports.builder.chooseFolder" : "reports.folders.other")
            }
            options={options}
            optionKey={({ id }) => `folder ${id}`}
            optionText={({ label }) => label}
            selectedKey={`folder ${folder}`}
            searchLabel={t("modules.reports.searchFolder")}
            searchPlaceholder={t("modules.reports.searchFolder")}
            listClassName="max-h-60 overflow-y-auto"
            panelTitle={t("reports.builder.chooseFolder")}
            onSelect={({ id }) => setFolder(id)}
          >
            {({ id, label }) => <SelectItem id={`folder ${id}`}>{label}</SelectItem>}
          </SearchableSelect>
        )}
        {!creating && (
          <Button
            variant="ghost"
            onPress={() => {
              setFolder("");
              setCreating(true);
            }}
          >
            {t("reports.builder.createFolder")}
          </Button>
        )}
        {error && <p role="alert">{t(builderError(error))}</p>}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!ready}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}
