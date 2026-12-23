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
import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  isRowComplete,
  leafFromRow,
  patternDraft,
} from "@/components/records/criteria/criteria-draft";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useClientRecordService } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { PatternEditor } from "./pattern-editor";
import "./custom-view-dialog.css";

export type CustomViewMode = "create" | "edit" | "clone";

export interface CustomViewDialogProps {
  mode: CustomViewMode;
  module: string;
  /** The view being changed or copied; absent for a new one. */
  view?: ListView;
  fields: readonly FieldDefinition[];
  /** Columns a new view starts with: those of the view the list shows now. */
  initialColumns?: readonly string[];
  users: readonly ValueUser[];
  onSaved: (view: ListView) => void;
  onDelete?: () => void;
  onClose: () => void;
}

/** Nothing a list cell can show. */
const NO_COLUMN = ["subform", "ALARM", "RRULE", "multireminder"];
const DEFAULT_COLUMNS = 5;

/** Creates, changes or copies a view of a module: name, conditions, columns, order and sharing. */
export function CustomViewDialog({
  mode,
  module,
  view,
  fields,
  initialColumns,
  users,
  onSaved,
  onDelete,
  onClose,
}: CustomViewDialogProps) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { timeZone } = useFormat();
  const service = useClientRecordService();
  const titleId = useId();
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
  const [columns, setColumns] = useState<readonly string[]>(() =>
    view
      ? view.columns.filter((column) => known.has(column))
      : initialColumns?.some((column) => known.has(column))
        ? initialColumns.filter((column) => known.has(column))
        : columnFields.slice(0, DEFAULT_COLUMNS).map((field) => field.apiName),
  );
  const [sort, setSort] = useState(view?.sort ?? null);
  const [sharing, setSharing] = useState<ViewSharing>(
    mode === "edit" && view?.details
      ? view.details.sharing
      : { access: "only_me", userIds: [], roleIds: [] },
  );
  const [columnSearch, setColumnSearch] = useState("");
  const [patternOpen, setPatternOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const subjects = useQuery({
    queryKey: ["view-share-subjects", module],
    queryFn: async () => (await service.listViewShareSubjects?.()) ?? { users: [], roles: [] },
    enabled: sharing.access === "selected",
  });

  const available = columnFields
    .filter(
      (field) =>
        !columns.includes(field.apiName) &&
        foldCase(label(field.apiName)).includes(foldCase(columnSearch.trim())),
    )
    .sort((a, b) => label(a.apiName).localeCompare(label(b.apiName), display.language));
  const move = (index: number, by: -1 | 1) => {
    const next = [...columns];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(index + by, 0, moved);
    setColumns(next);
  };

  const problem = (): string | null => {
    if (!name.trim()) return t("common.customViews.errors.enterName");
    if (
      !view?.criteriaHidden &&
      !criteria.rows.every(
        // Ready-made views may use a field the module does not list; it is fine until changed.
        (row) => stored.rows.includes(row) || isRowComplete(row, fields),
      )
    )
      return t("criteria.incomplete");
    if (!columns.length) return t("common.customViews.errors.selectColumn");
    if (sharing.access === "selected" && !sharing.userIds.length && !sharing.roleIds.length)
      return t("common.customViews.errors.chooseSubjects");
    return null;
  };

  async function save() {
    const refused = problem();
    setError(refused);
    if (refused) return;
    const input: CustomViewInput = {
      name: name.trim(),
      columns,
      ...(view?.criteriaHidden
        ? {}
        : {
            criteria: criteria.rows.length
              ? criteriaFromPattern(criteria.rows.map(leafFromRow), criteria.pattern)
              : null,
          }),
      sort,
      sharing,
    };
    setPending(true);
    try {
      const saved =
        mode === "edit" && view
          ? await service.updateView?.(module, view.id, input)
          : await service.createView?.(module, input);
      if (saved) onSaved(saved);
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

  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby={titleId}
      panelClassName="custom-view-panel"
    >
      <div className="custom-view-content" data-mode={mode}>
        <header className="custom-view-header">
          <h2 id={titleId} className="text-xl font-semibold">
            {mode === "edit"
              ? t("common.customViews.editView", { name: view?.name ?? "" })
              : t(mode === "clone" ? "common.customViews.cloneView" : "common.customViews.newView")}
          </h2>
          <Button
            variant="ghost"
            size="listIcon"
            aria-label={t("common.customViews.closeModal")}
            onPress={onClose}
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
          <div className="custom-view-section">
            <TextField
              label={t("common.customViews.viewNameLabel")}
              value={name}
              onChange={setName}
              autoFocus
              isRequired
              maxLength={100}
              isDisabled={pending}
              placeholder={t("common.customViews.viewNamePlaceholder")}
            />
          </div>

          <div className="custom-view-section">
            <span className="custom-view-section-title">
              {t("common.customViews.specifyCriteria")}
            </span>
            {view?.criteriaHidden ? (
              <p className="text-sm text-text-muted">{t("common.customViews.criteriaHidden")}</p>
            ) : (
              <PatternEditor
                module={module}
                fields={fields}
                users={users}
                draft={criteria}
                maxRows={MAX_VIEW_CRITERIA}
                onChange={setCriteria}
                onEditingPattern={setPatternOpen}
              />
            )}
          </div>

          <div className="custom-view-section">
            <span className="custom-view-section-title">
              {t("common.customViews.chooseColumns")}
            </span>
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
            <div className="flex flex-wrap items-center gap-3 text-md text-text">
              <label className="flex items-center gap-2">
                {t("common.customViews.sortBy")}
                <select
                  className={controlClass}
                  value={sort?.field ?? ""}
                  disabled={pending}
                  onChange={(event) =>
                    setSort(
                      event.target.value
                        ? { field: event.target.value, order: sort?.order ?? "asc" }
                        : null,
                    )
                  }
                >
                  <option value="">{t("common.customViews.noSort")}</option>
                  {columnFields
                    .filter((field) => !field.acceptsJsonArray)
                    .map((field) => (
                      <option key={field.apiName} value={field.apiName}>
                        {label(field.apiName)}
                      </option>
                    ))}
                </select>
              </label>
              {sort ? (
                <select
                  aria-label={t("common.customViews.sortOrder")}
                  className={controlClass}
                  value={sort.order}
                  disabled={pending}
                  onChange={(event) =>
                    setSort({ ...sort, order: event.target.value === "desc" ? "desc" : "asc" })
                  }
                >
                  <option value="asc">{t("common.customViews.ascending")}</option>
                  <option value="desc">{t("common.customViews.descending")}</option>
                </select>
              ) : null}
            </div>
          </div>

          <div className="custom-view-section" data-testid="sharing-section">
            <span className="custom-view-section-title">
              {t("common.customViews.shareWithPrompt")}
            </span>
            <RadioGroup
              label={t("common.customViews.shareWithLabel")}
              orientation="horizontal"
              value={sharing.access}
              onChange={(access) =>
                setSharing({ ...sharing, access: access as ViewSharing["access"] })
              }
              isDisabled={pending}
              options={[
                { value: "only_me", label: t("common.customViews.onlyMe") },
                { value: "everyone", label: t("common.customViews.everyone") },
                { value: "selected", label: t("common.customViews.selectedUsers") },
              ]}
            />
            {sharing.access === "selected" ? (
              <div className="flex flex-wrap gap-4">
                <MultiSelect
                  variant="users"
                  label={t("common.customViews.users")}
                  placeholder={t("common.customViews.chooseUsers")}
                  options={(subjects.data?.users ?? []).map(({ id, name }) => ({
                    id,
                    label: name,
                  }))}
                  value={sharing.userIds}
                  onChange={(userIds) => setSharing({ ...sharing, userIds })}
                />
                <MultiSelect
                  label={t("common.customViews.roles")}
                  placeholder={t("common.customViews.chooseRoles")}
                  options={(subjects.data?.roles ?? []).map(({ id, name }) => ({
                    id,
                    label: name,
                  }))}
                  value={sharing.roleIds}
                  onChange={(roleIds) => setSharing({ ...sharing, roleIds })}
                />
              </div>
            ) : null}
          </div>
        </div>

        <footer className="custom-view-footer">
          <div>
            {mode === "edit" && onDelete ? (
              <Button variant="danger" isDisabled={pending} onPress={onDelete}>
                {t("common.customViews.deleteView")}
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onPress={onClose} isDisabled={pending}>
              {t("common.actions.cancel")}
            </Button>
            <Button isDisabled={pending || patternOpen} isPending={pending} onPress={save}>
              {t("common.actions.save")}
            </Button>
          </div>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
