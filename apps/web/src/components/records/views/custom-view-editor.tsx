"use client";

import { isAppError, type ValidationError } from "@crm/core/errors";
import {
  type CustomViewInput,
  criteriaFromPattern,
  type FieldDefinition,
  type ListView,
  MAX_VIEW_CRITERIA,
  type ViewSharing,
} from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { useMemo, useState } from "react";
import {
  isRowComplete,
  leafFromRow,
  patternDraft,
} from "@/components/records/criteria/criteria-draft";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { leaveOpenForms, useChanged, useUnsavedChanges } from "../form/use-unsaved-changes";
import { EditorError, EditorPage } from "./editor-page";
import { PatternEditor } from "./pattern-editor";
import { RelatedConditions, relatedDrafts, relatedFromDrafts } from "./related-conditions";
import { SharingFields } from "./sharing-fields";

export type CustomViewMode = "create" | "edit" | "clone";

export interface CustomViewEditorProps {
  mode: CustomViewMode;
  module: string;
  /** The view being changed or copied; absent for a new one. */
  view?: ListView;
  fields: readonly FieldDefinition[];
  /** Columns a new view starts with: those of the view the list shows now. */
  initialColumns?: readonly string[];
  /** Whom a new view is shared with until the user changes it; nobody when absent. */
  initialSharing?: ViewSharing;
  users: readonly ValueUser[];
  onSaved: (view: ListView) => void;
  /** Of a ready-made view only the columns are the person's to choose, and an administrator's lock. */
  onReadyMade?: (choice: { columns: readonly string[]; locked: boolean }) => Promise<void> | void;
  /** Whether the person may lock a ready-made view. */
  mayLock?: boolean;
  onClose: () => void;
}

/** Nothing a list cell can show. */
const NO_COLUMN = ["subform", "ALARM", "RRULE", "multireminder"];
const DEFAULT_COLUMNS = 5;

/** Creates, changes or copies a view of a module: name, conditions, columns, sharing and lock. */
export function CustomViewEditor({
  mode,
  module,
  view,
  fields,
  initialColumns,
  initialSharing,
  users,
  onSaved,
  onReadyMade,
  mayLock = false,
  onClose,
}: CustomViewEditorProps) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { timeZone } = useFormat();
  const service = useClientRecordService();
  const columnFields = useMemo(
    () => fields.filter((field) => field.views.view && !NO_COLUMN.includes(field.dataType)),
    [fields],
  );
  const known = useMemo(() => new Set(columnFields.map((field) => field.apiName)), [columnFields]);
  const label = (apiName: string) => {
    const field = fields.find((candidate) => candidate.apiName === apiName);
    return field ? display.getFieldLabel(module, field) : apiName;
  };

  const [name, setName] = useState(
    mode === "clone"
      ? t("common.customViews.cloneName", { name: view?.name ?? "" })
      : (view?.name ?? ""),
  );
  const [stored] = useState(() => patternDraft(view?.criteria ?? null, timeZone));
  const [criteria, setCriteria] = useState(stored);
  const [related, setRelated] = useState(() => relatedDrafts(view?.relatedModules, timeZone));
  const [columns, setColumns] = useState<readonly string[]>(() =>
    view
      ? view.columns.filter((column) => known.has(column))
      : initialColumns?.some((column) => known.has(column))
        ? initialColumns.filter((column) => known.has(column))
        : columnFields.slice(0, DEFAULT_COLUMNS).map((field) => field.apiName),
  );
  const [sharing, setSharing] = useState<ViewSharing>(
    mode === "edit" && view?.details
      ? view.details.sharing
      : (initialSharing ?? { access: "only_me", userIds: [], roleIds: [] }),
  );
  const [locked, setLocked] = useState(
    mode === "edit" && Boolean(view?.details?.locked || view?.readyLock),
  );
  const [filters, setFilters] = useState(true);
  const [relates, setRelates] = useState(related.length > 0);
  const readyMade = mode === "edit" && view?.systemDefined === true;
  const rows = filters ? criteria : { ...criteria, rows: [], pattern: "" };
  const relatedRows = relates ? related : [];
  const [changed] = useChanged({ name, rows, relatedRows, columns, sharing, locked });
  const [columnSearch, setColumnSearch] = useState("");
  const [patternOpen, setPatternOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const available = columnFields
    .filter(
      (field) =>
        !columns.includes(field.apiName) &&
        foldCase(label(field.apiName)).includes(foldCase(columnSearch.trim())),
    )
    .sort((a, b) => label(a.apiName).localeCompare(label(b.apiName), display.language));
  const { dialog, settle } = useUnsavedChanges(changed && !pending, "discard");
  const move = (index: number, by: -1 | 1) => {
    const next = [...columns];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(index + by, 0, moved);
    setColumns(next);
  };

  const problem = (): string | null => {
    if (readyMade) return columns.length ? null : t("common.customViews.errors.selectColumn");
    if (!name.trim()) return t("common.customViews.errors.enterName");
    if (
      !view?.criteriaHidden &&
      !rows.rows.every(
        // Ready-made views may use a field the module does not list; it is fine until changed.
        (row) => stored.rows.includes(row) || isRowComplete(row, fields),
      )
    )
      return t("criteria.incomplete");
    if (relatedRows.some((draft) => !draft.complete)) return t("criteria.incomplete");
    if (!columns.length) return t("common.customViews.errors.selectColumn");
    if (sharing.access === "selected" && !sharing.userIds.length && !sharing.roleIds.length)
      return t("common.customViews.errors.chooseSubjects");
    return null;
  };

  async function save() {
    const refused = problem();
    setError(refused);
    if (refused) return;
    if (readyMade) {
      setPending(true);
      try {
        await onReadyMade?.({ columns, locked });
      } catch {
        setError(t("common.customViews.errors.saveFailed"));
        setPending(false);
      }
      return;
    }
    const input: CustomViewInput = {
      name: name.trim(),
      columns,
      ...(view?.criteriaHidden
        ? {}
        : {
            criteria: rows.rows.length
              ? criteriaFromPattern(rows.rows.map(leafFromRow), rows.pattern)
              : null,
            relatedModules: relatedFromDrafts(relatedRows),
          }),
      // The order is chosen in the list; one stored with the view stays.
      sort: view?.sort ?? null,
      sharing,
      locked: sharing.access !== "only_me" && locked,
    };
    setPending(true);
    try {
      const saved =
        mode === "edit" && view
          ? await service.updateView?.(module, view.id, input)
          : await service.createView?.(module, input);
      if (saved) {
        await settle();
        onSaved(saved);
      }
    } catch (failure) {
      // The reasons arrive in the user's language, one or more per part of the view.
      const reasons = isAppError(failure) ? (failure as ValidationError).fieldErrors : undefined;
      setError(
        Object.values(reasons ?? {})
          .flat()
          .join(" ") || t("common.customViews.errors.saveFailed"),
      );
    } finally {
      setPending(false);
    }
  }

  const criteriaTitle = t("common.customViews.specifyCriteria", {
    module: display.getModulePlural(module, t(`metadata.modules.${module}.plural` as MessageKey)),
  });
  const title =
    mode === "edit"
      ? t("common.customViews.editView", { name: view?.name ?? "" })
      : t(mode === "clone" ? "common.customViews.cloneView" : "common.customViews.newView");
  return (
    <EditorPage
      label={title}
      heading={
        <div className="w-96 max-w-full">
          <TextField
            label={t("common.customViews.viewNameLabel")}
            hideLabel
            value={name}
            onChange={setName}
            autoFocus={!readyMade}
            isRequired
            maxLength={100}
            isDisabled={pending || readyMade}
            placeholder={t("common.customViews.viewNamePlaceholder")}
          />
        </div>
      }
      onBack={() => leaveOpenForms(onClose)}
      actions={
        <>
          <Button variant="secondary" onPress={() => leaveOpenForms(onClose)} isDisabled={pending}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={pending || patternOpen} isPending={pending} onPress={save}>
            {t("common.actions.save")}
          </Button>
        </>
      }
    >
      {dialog}
      <EditorError>{error}</EditorError>
      {readyMade ? null : (
        <div className="view-editor-card">
          <div className="flex items-center justify-between">
            <span className="custom-view-section-title">{criteriaTitle}</span>
            {view?.criteriaHidden ? null : (
              <Switch
                label={criteriaTitle}
                hideLabel
                isSelected={filters}
                isDisabled={pending || patternOpen}
                onChange={setFilters}
              />
            )}
          </div>
          {view?.criteriaHidden ? (
            <p className="text-sm text-text-muted">{t("common.customViews.criteriaHidden")}</p>
          ) : filters ? (
            <PatternEditor
              module={module}
              fields={fields}
              users={users}
              draft={criteria}
              maxRows={MAX_VIEW_CRITERIA}
              onChange={setCriteria}
              onEditingPattern={setPatternOpen}
            />
          ) : null}
        </div>
      )}
      {readyMade || view?.criteriaHidden ? null : (
        <RelatedConditions
          module={module}
          users={users}
          drafts={related}
          enabled={relates}
          onEnabledChange={setRelates}
          onChange={(drafts) => setRelated([...drafts])}
        />
      )}
      <div className="view-editor-card">
        <span className="custom-view-section-title">{t("common.customViews.chooseColumns")}</span>
        <div className="custom-view-columns-container">
          <div className="custom-view-column-box">
            <div className="custom-view-column-header">
              <span>{t("common.customViews.available")}</span>
              <TextField
                label={t("common.customViews.searchAvailableColumns")}
                hideLabel
                value={columnSearch}
                onChange={setColumnSearch}
                placeholder={t("common.actions.search")}
                className="mt-1"
              />
            </div>
            <ul
              className="custom-view-column-list"
              aria-label={t("common.customViews.availableColumns")}
            >
              {available.map((field) => (
                <li key={field.apiName}>
                  <button
                    type="button"
                    className="custom-view-column-item w-full text-left"
                    disabled={pending}
                    onClick={() => setColumns([...columns, field.apiName])}
                  >
                    <span>{label(field.apiName)}</span>
                    <Icons.plus aria-hidden className="h-3 w-3 text-text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="custom-view-column-box">
            <div className="custom-view-column-header">
              {t("common.customViews.selected")} ({columns.length})
            </div>
            <ul
              className="custom-view-column-list"
              aria-label={t("common.customViews.selectedColumns")}
            >
              {columns.map((apiName, index) => {
                const name = label(apiName);
                const action = "p-1 hover:text-primary disabled:opacity-30";
                return (
                  <li key={apiName} className="custom-view-column-item">
                    <span>{name}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={t("common.customViews.moveColumnUp", { label: name })}
                        disabled={index === 0 || pending}
                        onClick={() => move(index, -1)}
                        className={action}
                      >
                        <Icons.chevronUp aria-hidden className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={t("common.customViews.moveColumnDown", { label: name })}
                        disabled={index === columns.length - 1 || pending}
                        onClick={() => move(index, 1)}
                        className={action}
                      >
                        <Icons.chevronDown aria-hidden className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={t("common.customViews.removeColumn", { label: name })}
                        disabled={pending}
                        onClick={() => setColumns(columns.filter((other) => other !== apiName))}
                        className={action}
                      >
                        <Icons.close aria-hidden className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
      {readyMade && mayLock ? (
        <div className="view-editor-card">
          <Switch
            label={t("common.customViews.lock")}
            description={t("common.customViews.lockReadyHint")}
            isSelected={locked}
            isDisabled={pending}
            onChange={setLocked}
          />
        </div>
      ) : null}
      {readyMade ? null : (
        <div className="view-editor-card">
          <SharingFields
            sharing={sharing}
            onChange={(next) => {
              if (next.access !== sharing.access) setLocked(false);
              setSharing(next);
            }}
            disabled={pending}
          />
          {sharing.access === "only_me" ? null : (
            <Switch
              label={t("common.customViews.lock")}
              description={t("common.customViews.lockHint")}
              isSelected={locked}
              isDisabled={pending}
              onChange={setLocked}
            />
          )}
        </div>
      )}
    </EditorPage>
  );
}
