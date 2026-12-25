"use client";

import type { ReportAggregate, ReportDateUnit, ReportLevel } from "@crm/core/definitions";
import {
  canReportAggregate,
  isReportDate,
  isReportNumber,
} from "@crm/core/definitions/report-fields";
import { MAX_REPORT_COLUMN_GROUPS, MAX_REPORT_GROUPS } from "@crm/core/definitions/types";
import type { FieldDefinition } from "@crm/core/records";
import { type ReactNode, useMemo, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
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
const FUNCTIONS = ["average", "sum", "min", "max", "unique"] as const;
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
  heading?: (source: FieldSource) => ReactNode;
  children: (field: FieldDefinition) => ReactNode;
  labelOf: (field: FieldDefinition) => string;
}) {
  const t = useUiTranslations();
  const [module, setModule] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind | "">("");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const shown = sources
    .filter(({ key }) => module === null || key === module)
    .map((source) => ({
      source,
      fields: source.fields.filter(
        (field) =>
          accepts(field) &&
          (!kind || kindOf(field) === kind) &&
          labelOf(field).toLocaleLowerCase().includes(needle),
      ),
    }))
    .filter(({ fields }) => fields.length > 0);
  return (
    <section aria-label={title} className="flex h-full flex-col gap-3 p-4">
      <h2 className="font-semibold">{title}</h2>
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
        {shown.map(({ source, fields }) => (
          <fieldset key={source.key} className="space-y-2">
            <legend className="mb-2 font-semibold">{heading?.(source) ?? source.label}</legend>
            {fields.map((field) => (
              <div key={field.apiName} className="pl-4">
                {children(field)}
              </div>
            ))}
          </fieldset>
        ))}
        {!shown.length && (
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

export function ColumnsPanel({ state, onClose }: PanelProps) {
  const t = useUiTranslations();
  const [columns, setColumns] = useState(state.draft.columns);
  const chosen = new Set(columns);
  const full = columns.length >= MAX_COLUMNS;
  return (
    <Panel
      title={t("modules.definitionWrites.columns")}
      sources={state.sources}
      labelOf={state.labelOf}
      hint={full ? t("reports.builder.atMost", { count: MAX_COLUMNS }) : undefined}
      changed={columns !== state.draft.columns && columns.length > 0}
      onClear={columns.length ? () => setColumns([]) : null}
      onDone={() => {
        state.update({ columns });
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
          onChange={(checked) =>
            setColumns(
              checked ? [...columns, apiName] : columns.filter((column) => column !== apiName),
            )
          }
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
}: PanelProps & { axis: "row" | "column"; accepts: (field: FieldDefinition) => boolean }) {
  const t = useUiTranslations();
  const before = useMemo(() => levelsOf(state.draft.grouping, axis), [state.draft.grouping, axis]);
  const [levels, setLevels] = useState(before);
  const other = levelsOf(state.draft.grouping, axis === "row" ? "column" : "row");
  const limit = axis === "row" ? MAX_REPORT_GROUPS : MAX_REPORT_COLUMN_GROUPS;
  const full = levels.length >= limit;
  return (
    <Panel
      title={t(`reports.builder.${axis}Groups`)}
      sources={state.sources}
      accepts={accepts}
      labelOf={state.labelOf}
      hint={t("reports.builder.atMost", { count: limit })}
      changed={levels !== before}
      onClear={levels.length ? () => setLevels([]) : null}
      onDone={() => {
        state.update({ grouping: axis === "row" ? [...levels, ...other] : [...other, ...levels] });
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
              isDisabled={!level && (full || other.some((item) => item.field === field.apiName))}
              onChange={(checked) =>
                setLevels(
                  checked
                    ? [...levels, levelOn(field, axis)]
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
  return (
    <Panel
      title={t("reports.builder.summaries")}
      sources={state.sources}
      accepts={(field) => FUNCTIONS.some((method) => canReportAggregate(field, method))}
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
          {FUNCTIONS.filter((name) => canReportAggregate(field, name)).map((name) => {
            const item = { field: field.apiName, function: name };
            const index = at(item);
            return (
              <Checkbox
                key={name}
                label={t(`reports.aggregate.${name}`, { field: state.labelOf(field) })}
                isSelected={index >= 0}
                isDisabled={full && index < 0}
                onChange={(checked) =>
                  setAggregates(
                    checked ? [...aggregates, item] : aggregates.filter((_, i) => i !== index),
                  )
                }
              />
            );
          })}
        </div>
      )}
    </Panel>
  );
}
