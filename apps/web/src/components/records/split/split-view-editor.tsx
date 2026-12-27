"use client";

import {
  criteriaFromPattern,
  type FieldDefinition,
  type ModuleApiName,
  type ViewSharing,
} from "@crm/core/records";
import {
  canSplitBy,
  MAX_SPLIT_CRITERIA,
  MAX_SPLIT_NAME,
  MAX_SPLIT_PARTS,
  MIN_SPLIT_PARTS,
  type SplitPart,
  type SplitView,
  type SplitViewInput,
} from "@crm/core/split-views/types";
import { useState } from "react";
import {
  isRowComplete,
  leafFromRow,
  type PatternDraft,
  patternDraft,
} from "@/components/records/criteria/criteria-draft";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { MAX_SELECTED_COLUMNS } from "@/components/records/search/column-limit";
import { ManageColumnsDialog } from "@/components/records/search/manage-columns-dialog";
import { EditorError, EditorPage } from "@/components/records/views/editor-page";
import { PatternEditor } from "@/components/records/views/pattern-editor";
import { SharingFields } from "@/components/records/views/sharing-fields";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { RecordChoice } from "@/components/ui/record-choice";
import { TextField } from "@/components/ui/text-field";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { useSplitFailureText } from "./split-failure";
import { NONE_OPTION } from "./split-part";
import "./split-view-editor.css";

/** Stands for "no value" among the choices; no option is stored like this. */
const EMPTY = "\u0000none";
const DEFAULT_PER_PART = 20;

interface CriteriaPart {
  key: number;
  name: string;
  stored: PatternDraft;
  draft: PatternDraft;
  columns: readonly string[];
  patternOpen: boolean;
}

/** Creates or changes a split view: what divides the records, the columns and who sees it. */
export function SplitViewEditor({
  module,
  fields,
  initialColumns,
  view,
  onSave,
  onCancel,
}: {
  module: ModuleApiName;
  /** Fields the reader may see, with translated labels. */
  fields: readonly FieldDefinition[];
  /** Of a new view: the columns of the list. */
  initialColumns: readonly string[];
  view?: SplitView;
  /** Stores the view; `settle` takes the question about changes away before the page is left. */
  onSave: (input: SplitViewInput, settle: () => Promise<void>) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const failureText = useSplitFailureText();
  const users = useUsers();
  const userNames = useUserNames();
  const people = (users.data ?? []).map((user) => ({ id: user.userId, name: user.name }));
  const dividing = fields.filter(canSplitBy);
  const offered = (chosen: readonly string[]) =>
    fields.filter((field) => field.views.view || chosen.includes(field.apiName));
  const startColumns = initialColumns.slice(0, MAX_SELECTED_COLUMNS);
  const newPart = (key: number): CriteriaPart => {
    const none = patternDraft(null, timeZone);
    return {
      key,
      name: "",
      stored: none,
      draft: none,
      columns: startColumns,
      patternOpen: false,
    };
  };

  const [name, setName] = useState(view?.name ?? "");
  const [basis, setBasis] = useState(view?.basis ?? "field");
  const [fieldName, setFieldName] = useState(view?.field ?? "");
  const [values, setValues] = useState<readonly string[]>(() =>
    view?.basis === "field" ? view.parts.map((part) => part.value ?? EMPTY) : [],
  );
  const [columns, setColumns] = useState<readonly string[]>(
    (view?.basis === "field" ? view.parts[0]?.columns : undefined) ?? startColumns,
  );
  const [columnsChanged, setColumnsChanged] = useState(false);
  const [parts, setParts] = useState<readonly CriteriaPart[]>(() =>
    view?.basis === "criteria"
      ? view.parts.map((part, key) => {
          const stored = patternDraft(part.criteria ?? null, timeZone);
          return {
            key,
            name: part.name ?? "",
            stored,
            draft: stored,
            columns: part.columns,
            patternOpen: false,
          };
        })
      : [],
  );
  /** The division whose card is open; the others stand in the list above it. */
  const [open, setOpen] = useState<CriteriaPart | null>(() =>
    view?.basis === "criteria" ? null : newPart(0),
  );
  const [choosing, setChoosing] = useState(false);
  const [sharing, setSharing] = useState<ViewSharing>(
    view?.sharing ?? { access: "only_me", userIds: [], roleIds: [] },
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed] = useChanged({ name, basis, fieldName, values, columns, parts, open, sharing });
  const { dialog, settle } = useUnsavedChanges(changed && !pending, "discard");

  const field = dividing.find((candidate) => candidate.apiName === fieldName);
  const known = !field
    ? []
    : field.dataType === "ownerlookup"
      ? people.map((user) => ({ id: user.id, label: user.name }))
      : [
          ...(field.picklist ?? [])
            .filter((option) => option.storedValue !== NONE_OPTION)
            .map((option) => ({ id: option.storedValue, label: option.displayValue })),
          { id: EMPTY, label: t("records.split.noValue") },
        ];
  // A division of an option or user that is gone can still be taken out.
  const options = [
    ...known,
    ...values
      .filter((value) => !known.some((option) => option.id === value))
      .map((value) => ({ id: value, label: userNames[value] ?? value })),
  ];
  const fits = (count: number) => count >= MIN_SPLIT_PARTS && count <= MAX_SPLIT_PARTS;
  const isComplete = (part: CriteriaPart) =>
    part.name.trim() !== "" &&
    part.columns.length > 0 &&
    !part.patternOpen &&
    part.draft.rows.length > 0 &&
    part.draft.rows.every((row) => part.stored.rows.includes(row) || isRowComplete(row, fields));
  const complete =
    name.trim() !== "" &&
    (sharing.access !== "selected" || sharing.userIds.length + sharing.roleIds.length > 0) &&
    (basis === "field"
      ? field !== undefined && fits(values.length) && columns.length > 0
      : open === null && fits(parts.length) && parts.every(isComplete));

  function chosenParts(): SplitPart[] {
    if (basis === "criteria")
      return parts.map((part) => ({
        name: part.name.trim(),
        criteria: criteriaFromPattern(part.draft.rows.map(leafFromRow), part.draft.pattern),
        columns: part.columns,
      }));
    return values.map((item) => {
      const value = item === EMPTY ? null : item;
      // A division keeps columns of its own until the common ones are chosen again.
      const stored =
        view?.field === fieldName ? view.parts.find((part) => part.value === value) : undefined;
      return { value, columns: (!columnsChanged && stored?.columns) || columns };
    });
  }
  async function save() {
    setPending(true);
    setError(null);
    try {
      const input: SplitViewInput = {
        module,
        name: name.trim(),
        sharing,
        basis,
        field: basis === "field" ? fieldName : null,
        // How many rows a division shows is no choice of this page.
        perPart: view?.perPart ?? DEFAULT_PER_PART,
        parts: chosenParts(),
      };
      await onSave(input, settle);
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setPending(false);
    }
  }
  const change = (patch: Partial<CriteriaPart>) =>
    setOpen((part) => (part ? { ...part, ...patch } : part));
  const listed = parts.some((part) => part.key === open?.key);
  function finish() {
    if (!open) return;
    setParts(
      listed ? parts.map((part) => (part.key === open.key ? open : part)) : [...parts, open],
    );
    setOpen(null);
  }
  const columnChoice = (value: readonly string[], onChange: (next: string[]) => void) => (
    <div className="flex flex-wrap items-center gap-2 text-md">
      <span className="custom-view-section-title">{t("records.split.columns")}</span>
      <Button
        variant="ghost"
        size="listIcon"
        aria-label={t("records.split.columns")}
        onPress={() => setChoosing(true)}
      >
        <Icons.fieldEdit aria-hidden className="size-4" />
      </Button>
      <span className="text-text-muted">
        {value
          .flatMap((column) => fields.find(({ apiName }) => apiName === column)?.label ?? [])
          .join(", ")}
      </span>
      {choosing ? (
        <ManageColumnsDialog
          isOpen
          onClose={() => setChoosing(false)}
          moduleLabel={name}
          title={t("records.split.columns")}
          allFields={offered(value)}
          selectedColumns={value.slice(0, MAX_SELECTED_COLUMNS)}
          onSave={onChange}
          requireOne
        />
      ) : null}
    </div>
  );
  const cancel = () => leaveOpenForms(onCancel);

  return (
    <EditorPage
      label={view ? t("records.split.editTitle", { name: view.name }) : t("records.split.create")}
      className="split-view-editor"
      actions={
        <>
          <Button variant="secondary" isDisabled={pending} onPress={cancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button isPending={pending} isDisabled={pending || !complete} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
        </>
      }
    >
      {dialog}
      <EditorError>{error}</EditorError>
      <div className="split-editor-fields">
        <div className="split-editor-name">
          <TextField
            label={t("records.split.name")}
            placeholder={t("records.split.namePlaceholder")}
            value={name}
            onChange={setName}
            maxLength={MAX_SPLIT_NAME}
            autoFocus
            isRequired
          />
        </div>
        <div className="split-editor-row">
          <span className="split-editor-label">{t("records.split.basis")}</span>
          <RadioGroup
            label={t("records.split.basis")}
            hideLabel
            orientation="horizontal"
            value={basis}
            onChange={(value) => setBasis(value as SplitViewInput["basis"])}
            options={[
              { value: "field", label: t("records.split.basisField") },
              { value: "criteria", label: t("records.split.basisCriteria") },
            ]}
          />
        </div>
        <div className="split-editor-row">
          <span className="split-editor-label">
            {t("records.split.field")}
            <TooltipTrigger>
              <Button variant="ghost" size="compact" aria-label={t("records.split.fieldHelp")}>
                <Icons.info aria-hidden className="size-4" />
              </Button>
              <Tooltip>{t("records.split.fieldHelp")}</Tooltip>
            </TooltipTrigger>
          </span>
          {basis === "field" ? (
            <RecordChoice
              id="split-field"
              label={t("records.split.field")}
              hideLabel
              value={field ? fieldName : null}
              onChange={(next) => {
                setFieldName(next ?? "");
                setValues([]);
              }}
              options={[
                { value: null, label: t("records.split.chooseField") },
                ...dividing.map((item) => ({ value: item.apiName, label: item.label })),
              ]}
              searchable
              mutedEmpty
            />
          ) : (
            <Button
              variant="secondary"
              className="justify-self-start"
              isDisabled={open !== null || parts.length >= MAX_SPLIT_PARTS}
              onPress={() => setOpen(newPart(Math.max(0, ...parts.map(({ key }) => key)) + 1))}
            >
              {t("records.split.addDivision")}
            </Button>
          )}
        </div>
        <SharingFields
          prompt={t("records.split.share")}
          sharing={sharing}
          onChange={setSharing}
          disabled={pending}
        />
      </div>
      <div className="split-editor-divisions">
        {basis === "field" ? (
          field ? (
            <>
              <div>
                <MultiSelect
                  showLabel
                  {...(field.dataType === "ownerlookup" ? { variant: "users" as const } : {})}
                  label={t("records.split.values")}
                  placeholder={t("records.split.chooseValues")}
                  options={options}
                  value={values}
                  onChange={(next) => {
                    if (next.length <= MAX_SPLIT_PARTS || next.length < values.length)
                      setValues(next);
                  }}
                />
                <Limits />
              </div>
              {columnChoice(columns, (next) => {
                setColumns(next);
                setColumnsChanged(true);
              })}
            </>
          ) : null
        ) : (
          <>
            <Limits />
            <ul aria-label={t("records.split.values")} className="space-y-2">
              {parts
                .filter((part) => part.key !== open?.key)
                .map((part) => (
                  <li
                    key={part.key}
                    className="flex items-center gap-2 border-b border-panel-border py-2"
                  >
                    <span className="flex-1 truncate">{part.name}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={open !== null}
                      aria-label={t("records.split.editDivision", { name: part.name })}
                      onPress={() => setOpen(part)}
                    >
                      <Icons.fieldEdit aria-hidden className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={open !== null}
                      aria-label={t("records.split.removeDivision", { name: part.name })}
                      onPress={() => setParts(parts.filter((other) => other !== part))}
                    >
                      <Icons.close aria-hidden className="size-4" />
                    </Button>
                  </li>
                ))}
            </ul>
            {open ? (
              <fieldset
                key={open.key}
                aria-label={t("records.split.createDivision")}
                className="flex min-w-0 flex-col gap-3 border-0 p-0"
              >
                <span className="font-semibold">{t("records.split.createDivision")}</span>
                <TextField
                  label={t("records.split.divisionName")}
                  placeholder={t("records.split.divisionPlaceholder")}
                  value={open.name}
                  onChange={(next) => change({ name: next })}
                  maxLength={MAX_SPLIT_NAME}
                  isRequired
                />
                <span className="custom-view-section-title">
                  {t("records.split.basisCriteria")}
                </span>
                <PatternEditor
                  module={module}
                  fields={fields}
                  users={people}
                  draft={open.draft}
                  maxRows={MAX_SPLIT_CRITERIA}
                  onChange={(draft) => change({ draft })}
                  onEditingPattern={(patternOpen) => change({ patternOpen })}
                />
                {columnChoice(open.columns, (next) => change({ columns: next }))}
                <Button className="self-start" isDisabled={!isComplete(open)} onPress={finish}>
                  {t("records.split.done")}
                </Button>
              </fieldset>
            ) : null}
          </>
        )}
      </div>
    </EditorPage>
  );
}

function Limits() {
  const t = useUiTranslations();
  return (
    <p className="mt-1 text-sm text-text-muted">
      {t("records.split.limits", { min: MIN_SPLIT_PARTS, max: MAX_SPLIT_PARTS })}
    </p>
  );
}
