"use client";

import type { ReportAggregate, ReportDateUnit, ReportLevel } from "@crm/core/definitions";
import {
  categoryPath,
  MAX_REPORT_CATEGORY_COLUMNS,
  type ReportCategory,
} from "@crm/core/definitions/report-categories";
import {
  canReportAggregate,
  isReportDate,
  isReportNumber,
  reportCategoryKind,
} from "@crm/core/definitions/report-fields";
import { recordCountPath } from "@crm/core/definitions/report-relations";
import { MAX_REPORT_COLUMN_GROUPS, MAX_REPORT_GROUPS } from "@crm/core/definitions/types";
import type { FieldDefinition } from "@crm/core/records";
import { type ReactNode, useMemo, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { ReportCategoryDialog } from "./report-category-dialog";
import { CategoryActions } from "./report-category-values";
import { type FieldSource, levelOn, type ReportDraftState } from "./report-draft";

const KINDS = ["text", "number", "date", "picklist", "boolean"] as const;
type Kind = (typeof KINDS)[number];
function kindOf(field: FieldDefinition): Kind {
  if (isReportDate(field)) return "date";
  if (isReportNumber(field)) return "number";
  if (field.dataType === "picklist" || field.dataType === "multiselectpicklist") return "picklist";
  return field.dataType === "boolean" ? "boolean" : "text";
}
const UNITS: readonly ReportDateUnit[] = [
  "day",
  "week",
  "month",
  "calendar_quarter",
  "calendar_year",
  "fiscal_week",
  "quarter",
  "year",
];
const FUNCTIONS = ["average", "sum", "min", "max"] as const;
const MAX_COLUMNS = 100;
const MAX_SUMMARIES = 20;

/** The frame of every panel: a module, a kind, a search, and what is left to tick. */
function Panel({
  title,
  sources,
  accepts = () => true,
  kinds = true,
  hint,
  changed,
  onClear,
  onDone,
  onCancel,
  lead,
  reportColumns,
  action,
  first,
  heading,
  children,
  labelOf,
}: {
  title: string;
  sources: readonly FieldSource[];
  accepts?: (field: FieldDefinition) => boolean;
  kinds?: boolean;
  hint?: string | undefined;
  changed: boolean;
  onClear: (() => void) | null;
  onDone: () => void;
  onCancel: () => void;
  /** Above the fields. */
  lead?: ReactNode;
  reportColumns?: (needle: string) => ReactNode;
  action?: ReactNode;
  first?: (source: FieldSource, needle: string) => ReactNode;
  heading?: (source: FieldSource) => ReactNode;
  children: (field: FieldDefinition) => ReactNode;
  labelOf: (field: FieldDefinition) => string;
}) {
  const t = useUiTranslations();
  const [module, setModule] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind | "">("");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const customColumns = reportColumns?.(needle);
  const shown = sources
    .filter(({ key }) => module === null || key === module)
    .map((source) => ({
      source,
      firstEntry: first?.(source, needle),
      fields: source.fields.filter(
        (field) =>
          accepts(field) &&
          (!kind || kindOf(field) === kind) &&
          labelOf(field).toLocaleLowerCase().includes(needle),
      ),
    }))
    .filter(({ fields, firstEntry }) => fields.length > 0 || firstEntry);
  return (
    <section aria-label={title} className="flex h-full flex-col gap-3 p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </header>
      <div className="flex flex-wrap gap-2">
        <select
          className={`${controlClass} min-w-0 flex-1`}
          aria-label={t("reports.builder.module")}
          value={module === null ? "all" : `key ${module}`}
          onChange={({ target }) =>
            setModule(target.value === "all" ? null : target.value.slice("key ".length))
          }
        >
          <option value="all">{t("reports.builder.allModules")}</option>
          {sources.map(({ key, label }) => (
            <option key={key} value={`key ${key}`}>
              {label}
            </option>
          ))}
        </select>
        {kinds && (
          <select
            className={`${controlClass} min-w-0 flex-1`}
            aria-label={t("reports.builder.kind")}
            value={kind}
            onChange={({ target }) => setKind(target.value as Kind | "")}
          >
            <option value="">{t("reports.builder.kinds.all")}</option>
            {KINDS.map((id) => (
              <option key={id} value={id}>
                {t(`reports.builder.kinds.${id}`)}
              </option>
            ))}
          </select>
        )}
      </div>
      <input
        type="search"
        // The panel replaces the list its pencil stood in, so the keyboard goes on here.
        // biome-ignore lint/a11y/noAutofocus: opened by the person's own press
        autoFocus
        className={`${controlClass} w-full`}
        aria-label={t("reports.builder.searchFields")}
        placeholder={t("common.actions.search")}
        value={query}
        onChange={({ target }) => setQuery(target.value)}
      />
      {hint && <p className="text-sm text-text-muted">{hint}</p>}
      <div className="flex justify-end">
        <Button variant="ghost" isDisabled={!onClear} onPress={() => onClear?.()}>
          {t("reports.builder.clearAll")}
        </Button>
      </div>
      <div className="max-h-[50dvh] flex-1 space-y-4 overflow-y-auto">
        {lead}
        {customColumns}
        {shown.map(({ source, fields, firstEntry }) => (
          <fieldset key={source.key} className="space-y-2">
            <legend className="mb-2 font-semibold">{heading?.(source) ?? source.label}</legend>
            {firstEntry && <div className="pl-4">{firstEntry}</div>}
            {fields.map((field) => (
              <div key={field.apiName} className="pl-4">
                {children(field)}
              </div>
            ))}
          </fieldset>
        ))}
        {!shown.length && !customColumns && (
          <div className="space-y-2 py-6 text-center text-text-muted">
            <p>{t("reports.builder.noField")}</p>
            {(needle || kind || module !== null) && (
              <Button
                variant="ghost"
                onPress={() => {
                  setModule(null);
                  setKind("");
                  setQuery("");
                }}
              >
                {t("reports.builder.showAllFields")}
              </Button>
            )}
          </div>
        )}
      </div>
      <footer className="flex gap-3 border-t border-border pt-3">
        <Button isDisabled={!changed} onPress={onDone}>
          {t("reports.builder.done")}
        </Button>
        <Button variant="secondary" onPress={onCancel}>
          {t("common.actions.cancel")}
        </Button>
      </footer>
    </section>
  );
}
interface PanelProps {
  state: ReportDraftState;
  onClose: () => void;
}

function useCategoryPicker(
  state: ReportDraftState,
  chosen: ReadonlySet<string>,
  full: boolean,
  select: (path: string, checked: boolean) => void,
  enabled = true,
) {
  const t = useUiTranslations();
  const [categories, setCategories] = useState(state.draft.categories);
  const [editor, setEditor] = useState<ReportCategory | "new" | null>(null);
  const action = enabled && (
    <>
      <Button
        variant="icon"
        aria-label={t("reports.category.title")}
        isDisabled={
          full ||
          categories.length >= MAX_REPORT_CATEGORY_COLUMNS ||
          !state.fields.some(reportCategoryKind)
        }
        onPress={() => setEditor("new")}
      >
        <Icons.plus className="size-4" aria-hidden />
      </Button>
      {editor && (
        <ReportCategoryDialog
          initial={editor === "new" ? null : editor}
          fields={state.fields}
          labelOf={state.labelOf}
          optionsOf={state.categoryOptions}
          onClose={() => setEditor(null)}
          onDone={(category) => {
            if (editor === "new") {
              setCategories([...categories, category]);
              select(categoryPath(category), true);
            } else {
              setCategories(categories.map((item) => (item.id === category.id ? category : item)));
            }
            setEditor(null);
          }}
        />
      )}
    </>
  );
  const shown = (needle: string) => {
    const matches = categories.filter(({ name }) => name.toLocaleLowerCase().includes(needle));
    if (!enabled || !matches.length) return null;
    return (
      <fieldset className="space-y-2">
        <legend className="mb-2 font-semibold">{t("reports.category.reportColumns")}</legend>
        {matches.map((category) => {
          const path = categoryPath(category);
          return (
            <div key={path} className="group flex items-center justify-between gap-2 pl-4">
              <Checkbox
                label={category.name}
                isSelected={chosen.has(path)}
                isDisabled={full && !chosen.has(path)}
                onChange={(checked) => select(path, checked)}
              />
              <CategoryActions
                name={category.name}
                onManage={() => setEditor(category)}
                onDelete={() => {
                  setCategories(categories.filter((item) => item.id !== category.id));
                  select(path, false);
                }}
              />
            </div>
          );
        })}
      </fieldset>
    );
  };
  const gone = new Set(
    state.draft.categories
      .filter(({ id }) => !categories.some((item) => item.id === id))
      .map(categoryPath),
  );
  return {
    action,
    shown,
    changed: categories !== state.draft.categories,
    patch: {
      categories,
      columns: state.draft.columns.filter((path) => !gone.has(path)),
      grouping: state.draft.grouping.filter(({ field }) => !gone.has(field)),
      sort: state.draft.sort && !gone.has(state.draft.sort.field) ? state.draft.sort : null,
    },
  };
}

export function ColumnsPanel({
  state,
  onClose,
  joinedPart = false,
}: PanelProps & { joinedPart?: boolean }) {
  const t = useUiTranslations();
  const [columns, setColumns] = useState(state.draft.columns);
  const chosen = new Set(columns);
  const full = columns.length >= MAX_COLUMNS;
  const select = (path: string, checked: boolean) =>
    setColumns((current) =>
      checked ? [...current, path] : current.filter((column) => column !== path),
    );
  const categories = useCategoryPicker(state, chosen, full, select);
  return (
    <Panel
      title={t("modules.definitionWrites.columns")}
      sources={state.sources}
      labelOf={state.labelOf}
      hint={full ? t("reports.builder.atMost", { count: MAX_COLUMNS }) : undefined}
      action={joinedPart ? undefined : categories.action}
      reportColumns={joinedPart ? undefined : categories.shown}
      changed={
        (columns !== state.draft.columns || categories.changed) &&
        (joinedPart || columns.length > 0)
      }
      onClear={columns.length ? () => setColumns([]) : null}
      onDone={() => {
        state.update({ ...categories.patch, columns });
        onClose();
      }}
      onCancel={onClose}
      heading={({ label, fields }) => {
        const names = fields.map(({ apiName }) => apiName);
        const missing = names.filter((name) => !chosen.has(name));
        return (
          <Checkbox
            label={label}
            isSelected={missing.length === 0}
            isIndeterminate={missing.length > 0 && missing.length < names.length}
            onChange={() =>
              setColumns(
                missing.length
                  ? [...columns, ...missing].slice(0, MAX_COLUMNS)
                  : columns.filter((name) => !names.includes(name)),
              )
            }
          />
        );
      }}
    >
      {({ apiName, ...field }) => (
        <Checkbox
          label={state.labelOf({ apiName, ...field })}
          isSelected={chosen.has(apiName)}
          isDisabled={full && !chosen.has(apiName)}
          onChange={(checked) => select(apiName, checked)}
        />
      )}
    </Panel>
  );
}

export function GroupsPanel({
  state,
  axis,
  accepts,
  onClose,
  shared = false,
}: PanelProps & {
  shared?: boolean;
  axis: "row" | "column";
  accepts: (field: FieldDefinition) => boolean;
}) {
  const t = useUiTranslations();
  const before = useMemo(() => levelsOf(state.draft.grouping, axis), [state.draft.grouping, axis]);
  const [levels, setLevels] = useState(before);
  const other = levelsOf(state.draft.grouping, axis === "row" ? "column" : "row");
  const limit = shared ? 1 : axis === "row" ? MAX_REPORT_GROUPS : MAX_REPORT_COLUMN_GROUPS;
  const full = levels.length >= limit;
  const categories = useCategoryPicker(
    state,
    new Set(levels.map(({ field }) => field)),
    full,
    (path, checked) =>
      setLevels((current) =>
        checked
          ? [...current, { field: path, direction: "asc" }]
          : current.filter(({ field }) => field !== path),
      ),
    axis === "row",
  );
  return (
    <Panel
      title={t(`reports.builder.${axis}Groups`)}
      sources={state.sources}
      accepts={accepts}
      labelOf={state.labelOf}
      hint={t("reports.builder.atMost", { count: limit })}
      action={shared ? undefined : categories.action}
      reportColumns={shared ? undefined : categories.shown}
      changed={(levels !== before || categories.changed) && (!shared || levels.length === 1)}
      onClear={!shared && levels.length ? () => setLevels([]) : null}
      onDone={() => {
        state.update({
          ...categories.patch,
          grouping: axis === "row" ? [...levels, ...other] : [...other, ...levels],
        });
        onClose();
      }}
      onCancel={onClose}
    >
      {(field) => {
        const level = levels.find((item) => item.field === field.apiName);
        const name = state.labelOf(field);
        return (
          <>
            <Checkbox
              label={name}
              isSelected={level !== undefined}
              // A field groups the rows or the columns, never both.
              isDisabled={
                !level && ((full && !shared) || other.some((item) => item.field === field.apiName))
              }
              onChange={(checked) =>
                setLevels(
                  checked
                    ? [...(shared ? [] : levels), levelOn(field, axis)]
                    : levels.filter((item) => item !== level),
                )
              }
            />
            {level?.unit && (
              <select
                className={`${controlClass} mt-2 ml-6`}
                aria-label={t("reports.builder.period", { name })}
                value={level.unit}
                onChange={({ target }) =>
                  setLevels(
                    levels.map((item) =>
                      item === level ? { ...item, unit: target.value as ReportDateUnit } : item,
                    ),
                  )
                }
              >
                {UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`reports.builder.by.${unit}`)}
                  </option>
                ))}
              </select>
            )}
          </>
        );
      }}
    </Panel>
  );
}
export const levelsOf = (levels: readonly ReportLevel[], axis: "row" | "column") =>
  levels.filter((level) => (level.axis === "column") === (axis === "column"));

export function SummariesPanel({ state, onClose }: PanelProps) {
  const t = useUiTranslations();
  const [aggregates, setAggregates] = useState(state.draft.aggregates);
  const full = aggregates.length >= MAX_SUMMARIES;
  const at = (item: ReportAggregate) =>
    aggregates.findIndex((other) => other.field === item.field && other.function === item.function);
  const choice = (item: ReportAggregate, field: string) => {
    const index = at(item);
    return (
      <Checkbox
        key={item.function}
        label={t(`reports.aggregate.${item.function}`, { field })}
        isSelected={index >= 0}
        isDisabled={full && index < 0}
        onChange={(checked) =>
          setAggregates((current) =>
            checked ? [...current, item] : current.filter((_, i) => i !== index),
          )
        }
      />
    );
  };
  const sourceFor = new Map<string, string>();
  for (const source of state.sources)
    if (source.type !== "subform" && !sourceFor.has(source.module))
      sourceFor.set(source.module, source.key);
  return (
    <Panel
      title={t("reports.builder.summaries")}
      sources={state.sources}
      accepts={(field) =>
        isReportNumber(field) || at({ field: field.apiName, function: "unique" }) >= 0
      }
      first={(source, needle) => {
        if (sourceFor.get(source.module) !== source.key) return null;
        const name = state.moduleLabel(source.module);
        const label = t("reports.aggregate.unique", { field: name });
        return label.toLocaleLowerCase().includes(needle)
          ? choice({ field: recordCountPath(source.module), function: "unique" }, name)
          : null;
      }}
      kinds={false}
      labelOf={state.labelOf}
      hint={full ? t("reports.builder.atMost", { count: MAX_SUMMARIES }) : undefined}
      changed={aggregates !== state.draft.aggregates}
      onClear={aggregates.length ? () => setAggregates([]) : null}
      onDone={() => {
        state.update({ aggregates });
        onClose();
      }}
      onCancel={onClose}
      lead={<Checkbox label={t("reports.builder.showCount")} isSelected isDisabled />}
    >
      {(field) => (
        <div className="space-y-2">
          {FUNCTIONS.filter((method) => canReportAggregate(field, method)).map((method) =>
            choice({ field: field.apiName, function: method }, state.labelOf(field)),
          )}
          {at({ field: field.apiName, function: "unique" }) >= 0 &&
            choice({ field: field.apiName, function: "unique" }, state.labelOf(field))}
        </div>
      )}
    </Panel>
  );
}
