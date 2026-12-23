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
  SPLIT_PER_PART,
  type SplitPart,
  type SplitView,
  type SplitViewInput,
} from "@crm/core/split-views/types";
import { type ReactNode, useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  isRowComplete,
  leafFromRow,
  type PatternDraft,
  patternDraft,
} from "@/components/records/criteria/criteria-draft";
import { MAX_SELECTED_COLUMNS } from "@/components/records/search/column-limit";
import { PatternEditor } from "@/components/records/views/pattern-editor";
import { SharingFields } from "@/components/records/views/sharing-fields";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { useSplitFailureText } from "./split-failure";
import { NONE_OPTION } from "./split-part";
import "@/components/records/views/custom-view-dialog.css";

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
export function SplitViewDialog({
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
  onSave: (input: SplitViewInput) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const titleId = useId();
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
      : [newPart(0), newPart(1)],
  );
  const [perPart, setPerPart] = useState(view?.perPart ?? DEFAULT_PER_PART);
  const [sharing, setSharing] = useState<ViewSharing>(
    view?.sharing ?? { access: "only_me", userIds: [], roleIds: [] },
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  const complete =
    name.trim() !== "" &&
    (sharing.access !== "selected" || sharing.userIds.length + sharing.roleIds.length > 0) &&
    (basis === "field"
      ? field !== undefined && fits(values.length) && columns.length > 0
      : fits(parts.length) &&
        parts.every(
          (part) =>
            part.name.trim() !== "" &&
            part.columns.length > 0 &&
            !part.patternOpen &&
            part.draft.rows.length > 0 &&
            part.draft.rows.every(
              (row) => part.stored.rows.includes(row) || isRowComplete(row, fields),
            ),
        ));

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
      await onSave({
        module,
        name: name.trim(),
        sharing,
        basis,
        field: basis === "field" ? fieldName : null,
        perPart,
        parts: chosenParts(),
      });
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setPending(false);
    }
  }
  const change = (key: number, patch: Partial<CriteriaPart>) =>
    setParts((all) => all.map((part) => (part.key === key ? { ...part, ...patch } : part)));
  const columnChoice = (value: readonly string[], onChange: (next: string[]) => void) => (
    <MultiSelect
      showLabel
      label={t("records.split.columns")}
      placeholder={t("records.split.chooseColumns")}
      options={offered(value).map((item) => ({ id: item.apiName, label: item.label }))}
      value={value}
      onChange={(next) => {
        if (next.length <= MAX_SELECTED_COLUMNS || next.length < value.length) onChange(next);
      }}
    />
  );

  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      aria-labelledby={titleId}
      panelClassName="custom-view-panel"
    >
      <div className="custom-view-content">
        <header className="custom-view-header">
          <h2 id={titleId} className="text-xl font-semibold">
            {view ? t("records.split.editTitle", { name: view.name }) : t("records.split.create")}
          </h2>
          <Button
            variant="ghost"
            size="listIcon"
            aria-label={t("common.customViews.closeModal")}
            onPress={onCancel}
          >
            <Icons.close aria-hidden className="h-4 w-4" />
          </Button>
        </header>
        <div className="custom-view-body">
          {error ? (
            <div
              role="alert"
              className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
            >
              {error}
            </div>
          ) : null}
          <TextField
            label={t("records.split.name")}
            value={name}
            onChange={setName}
            maxLength={MAX_SPLIT_NAME}
            autoFocus
            isRequired
          />
          <RadioGroup
            label={t("records.split.basis")}
            orientation="horizontal"
            value={basis}
            onChange={(value) => setBasis(value as SplitViewInput["basis"])}
            options={[
              { value: "field", label: t("records.split.basisField") },
              { value: "criteria", label: t("records.split.basisCriteria") },
            ]}
          />
          {basis === "field" ? (
            <>
              <Labelled label={t("records.split.field")}>
                <select
                  className={`${controlClass} w-full`}
                  value={field ? fieldName : ""}
                  onChange={(event) => {
                    setFieldName(event.target.value);
                    setValues([]);
                  }}
                >
                  <option value="">{t("records.split.chooseField")}</option>
                  {dividing.map((item) => (
                    <option key={item.apiName} value={item.apiName}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </Labelled>
              {field ? (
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
              ) : null}
              {columnChoice(columns, (next) => {
                setColumns(next);
                setColumnsChanged(true);
              })}
            </>
          ) : (
            <>
              <Limits />
              {parts.map((part, index) => {
                const title = t("records.split.division", { count: index + 1 });
                return (
                  <fieldset
                    key={part.key}
                    aria-label={title}
                    className="flex flex-col gap-3 rounded-md border border-panel-border p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{title}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={parts.length <= MIN_SPLIT_PARTS}
                        aria-label={t("records.split.removeDivision", { count: index + 1 })}
                        onPress={() => setParts(parts.filter((other) => other !== part))}
                      >
                        <Icons.close aria-hidden className="size-4" />
                      </Button>
                    </div>
                    <TextField
                      label={t("records.split.divisionName")}
                      value={part.name}
                      onChange={(next) => change(part.key, { name: next })}
                      maxLength={MAX_SPLIT_NAME}
                      isRequired
                    />
                    <PatternEditor
                      module={module}
                      fields={fields}
                      users={people}
                      draft={part.draft}
                      maxRows={MAX_SPLIT_CRITERIA}
                      onChange={(draft) => change(part.key, { draft })}
                      onEditingPattern={(patternOpen) => change(part.key, { patternOpen })}
                    />
                    {columnChoice(part.columns, (next) => change(part.key, { columns: next }))}
                  </fieldset>
                );
              })}
              <Button
                variant="secondary"
                className="self-start"
                isDisabled={parts.length >= MAX_SPLIT_PARTS}
                onPress={() =>
                  setParts([...parts, newPart(Math.max(...parts.map((part) => part.key)) + 1)])
                }
              >
                {t("records.split.addDivision")}
              </Button>
            </>
          )}
          <Labelled label={t("records.split.perPart")}>
            <select
              className={controlClass}
              value={perPart}
              onChange={(event) => setPerPart(Number(event.target.value))}
            >
              {SPLIT_PER_PART.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </Labelled>
          <SharingFields sharing={sharing} onChange={setSharing} disabled={pending} />
        </div>
        <footer className="custom-view-footer justify-end gap-2">
          <Button variant="secondary" isDisabled={pending} onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button isPending={pending} isDisabled={pending || !complete} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the child
    <label className="block">
      <span className="mb-1 block">{label}</span>
      {children}
    </label>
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
