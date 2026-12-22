"use client";

import type {
  ReportAggregate,
  ReportAggregateFunction,
  ReportDateUnit,
  ReportDefinition,
  ReportDirection,
  ReportGroup,
  ReportInput,
  ReportSort,
} from "@crm/core/definitions";
import {
  isReportDate,
  isReportGroupable,
  isReportNumber,
} from "@crm/core/definitions/report-fields";
import type { FieldDefinition } from "@crm/core/records";
import { useEffect, useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import type { ReportResult } from "./port";
import type { ReportBuilderActions } from "./report-actions";
import { ReportTable } from "./report-table";

const UNITS: readonly ReportDateUnit[] = ["day", "week", "month", "quarter", "year"];
const FUNCTIONS: readonly ReportAggregateFunction[] = ["sum", "average", "min", "max"];
const MAX_GROUPS = 3;
/** Error code when no answer arrived. */
const FAILED = "unavailable";
const MAX_SUMMARIES = 20;
const ERRORS: Record<string, MessageKey> = {
  conflict: "modules.definitionWrites.stale",
  forbidden: "modules.definitionWrites.forbidden",
  validation: "modules.definitionWrites.validation",
};

type Draft = {
  name: string;
  description: string;
  folder: string;
  columns: readonly string[];
  /** Null: stored conditions are nested and stay as they are. */
  criteria: CriteriaDraft | null;
  grouping: readonly ReportGroup[];
  aggregates: readonly ReportAggregate[];
  sort: ReportSort | null;
};

const groupOn = (
  field: FieldDefinition,
  direction: ReportDirection,
  unit?: ReportDateUnit,
): ReportGroup => ({
  field: field.apiName,
  direction,
  ...(isReportDate(field) ? { unit: unit ?? "month" } : {}),
});
const sameSummary = (a: ReportAggregate, b: ReportAggregate) =>
  a.field === b.field && a.function === b.function;
const without = <T,>(list: readonly T[], index: number) => list.filter((_, at) => at !== index);

export function ReportBuilder({
  module,
  actions,
  initial,
  folders = [],
  onCancel,
  onSaved,
}: {
  module: string;
  actions: ReportBuilderActions;
  initial?: ReportDefinition;
  /** Folder names already in use. */
  folders?: readonly string[];
  onCancel(): void;
  onSaved(report: ReportDefinition): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { timeZone } = useFormat();
  const folderList = useId();
  const [fields, setFields] = useState<readonly FieldDefinition[]>([]);
  const [users, setUsers] = useState<readonly ValueUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => ({
    name: initial?.name ?? "",
    description: initial?.description ?? "",
    folder: initial?.folder ?? "",
    columns: initial?.columns ?? [],
    criteria: draftFromCriteria(initial?.criteria ?? null, timeZone),
    grouping: initial?.grouping ?? [],
    aggregates: initial?.aggregates ?? [],
    sort: initial?.sort ?? null,
  }));
  const [fieldQuery, setFieldQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Repeating the same save after a lost answer must not create a second report. */
  const [saveKey, setSaveKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReportResult | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload explicitly retries the same read.
  useEffect(() => {
    let active = true;
    setLoading(true);
    actions
      .fields(module)
      .then((result) => {
        if (!active) return;
        if (result.ok) {
          setFields(result.value.fields);
          setUsers(result.value.users);
          setError(null);
        } else setError(result.error.code);
      })
      .catch(() => active && setError(FAILED))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [actions, module, reload]);

  function update(patch: Partial<Draft>) {
    setSaveKey(null);
    setPreview(null);
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  }
  const find = (name: string) => fields.find((field) => field.apiName === name);
  const labelOf = (field: FieldDefinition) => display.getFieldLabel(module, field);
  const label = (name: string) => {
    const field = find(name);
    return field ? labelOf(field) : name;
  };
  const byLabel = (list: readonly FieldDefinition[]) =>
    [...list].sort((a, b) => labelOf(a).localeCompare(labelOf(b)));
  const groupable = byLabel(fields.filter(isReportGroupable));
  const numeric = byLabel(fields.filter(isReportNumber));
  const fieldOptions = (list: readonly FieldDefinition[]) =>
    list.map((field) => (
      <option key={field.apiName} value={field.apiName}>
        {labelOf(field)}
      </option>
    ));

  const input = (): ReportInput => ({
    module,
    name: draft.name.trim(),
    description: draft.description,
    folder: draft.folder.trim(),
    columns: draft.columns,
    criteria: draft.criteria ? criteriaFromDraft(draft.criteria) : (initial?.criteria ?? null),
    grouping: draft.grouping,
    aggregates: draft.aggregates,
    sort: draft.sort,
  });
  const runnable =
    !loading &&
    draft.columns.length > 0 &&
    (!draft.criteria || isDraftComplete(draft.criteria, fields));
  async function submit(save: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (save) {
        const key = saveKey ?? crypto.randomUUID();
        setSaveKey(key);
        const result = await actions.save(
          input(),
          initial
            ? { id: initial.id, expectedRevision: initial.revision }
            : { idempotencyKey: key },
        );
        if (result.ok) onSaved(result.value);
        else setError(result.error.code);
      } else {
        const result = await actions.run({
          ...input(),
          name: draft.name.trim() || t("modules.definitionWrites.builder"),
        });
        if (result.ok) setPreview(result.value);
        else setError(result.error.code);
      }
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }
  const move = (index: number, by: -1 | 1) => {
    const next = [...draft.columns];
    const [column] = next.splice(index, 1);
    if (column) next.splice(index + by, 0, column);
    update({ columns: next });
  };
  const directionSelect = (
    name: string,
    value: ReportDirection,
    onChange: (direction: ReportDirection) => void,
  ) => (
    <select
      className={controlClass}
      aria-label={name}
      value={value}
      onChange={(event) => onChange(event.target.value === "desc" ? "desc" : "asc")}
    >
      <option value="asc">{t("reports.builder.asc")}</option>
      <option value="desc">{t("reports.builder.desc")}</option>
    </select>
  );
  const freeGroup = groupable.find(
    (field) => !draft.grouping.some((group) => group.field === field.apiName),
  );
  const freeSummary = numeric
    .flatMap((field) => FUNCTIONS.map((name) => ({ field: field.apiName, function: name })))
    .find((item) => !draft.aggregates.some((other) => sameSummary(other, item)));
  const needle = fieldQuery.trim().toLocaleLowerCase();

  return (
    <section
      className="min-h-full bg-bg text-md"
      aria-label={t("modules.definitionWrites.builder")}
    >
      <header className="flex items-center justify-between gap-4 border-b border-border bg-surface p-5">
        <div>
          <h1 className="text-xl font-semibold">
            {t(initial ? "reports.builder.edit" : "reports.builder.new")}
          </h1>
          <p className="mt-1 text-text-muted">{display.getModulePlural(module)}</p>
        </div>
        <div className="flex gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            variant="secondary"
            isDisabled={busy || !runnable}
            onPress={() => void submit(false)}
          >
            {t("modules.definitionWrites.run")}
          </Button>
          <Button
            isDisabled={busy || !runnable || !draft.name.trim()}
            onPress={() => void submit(true)}
          >
            {t("common.actions.save")}
          </Button>
        </div>
      </header>
      {loading && (
        <p role="status" className="p-5">
          {t("modules.reports.loading")}
        </p>
      )}
      {error && (
        <div className="p-5">
          <p role="alert">{t(ERRORS[error] ?? "modules.definitionWrites.error")}</p>
          {!fields.length && (
            <Button variant="secondary" onPress={() => setReload((n) => n + 1)}>
              {t("modules.assignment.retry")}
            </Button>
          )}
        </div>
      )}
      {!loading && !error && (!runnable || !draft.name.trim()) && (
        <p className="px-5 pt-5 text-text-muted">{t("reports.builder.incomplete")}</p>
      )}
      <fieldset disabled={busy || loading} className="grid gap-6 p-5 lg:grid-cols-[18rem_1fr]">
        <aside className="space-y-5 rounded border border-border bg-surface p-5">
          <TextField
            label={t("modules.reports.reportName")}
            value={draft.name}
            isRequired
            maxLength={255}
            onChange={(name) => update({ name })}
          />
          <TextField
            label={t("modules.reports.description")}
            value={draft.description}
            maxLength={4000}
            onChange={(description) => update({ description })}
          />
          <label className="block">
            <span className="mb-1 block">{t("reports.builder.folder")}</span>
            <input
              type="text"
              className={`${controlClass} w-full`}
              list={folderList}
              maxLength={100}
              value={draft.folder}
              onChange={(event) => update({ folder: event.target.value })}
            />
            <datalist id={folderList}>
              {folders.map((folder) => (
                <option key={folder} value={folder} />
              ))}
            </datalist>
          </label>
          <h2 className="font-semibold">{t("modules.definitionWrites.columns")}</h2>
          <input
            type="search"
            className={`${controlClass} w-full`}
            aria-label={t("reports.builder.searchFields")}
            placeholder={t("reports.builder.searchFields")}
            value={fieldQuery}
            onChange={(event) => setFieldQuery(event.target.value)}
          />
          <div className="max-h-[32rem] space-y-3 overflow-y-auto">
            {fields
              .filter((field) => labelOf(field).toLocaleLowerCase().includes(needle))
              .map((field) => (
                <Checkbox
                  key={field.apiName}
                  label={labelOf(field)}
                  isSelected={draft.columns.includes(field.apiName)}
                  onChange={(checked) =>
                    update({
                      columns: checked
                        ? [...draft.columns, field.apiName]
                        : draft.columns.filter((column) => column !== field.apiName),
                    })
                  }
                />
              ))}
          </div>
        </aside>
        <div className="space-y-6 rounded border border-border bg-surface p-5">
          <h2 className="font-semibold">{t("modules.definitionWrites.selectedColumns")}</h2>
          <ol className="space-y-2">
            {draft.columns.map((column, index) => (
              <li key={column} className="flex items-center gap-3 border-b border-border py-2">
                <span className="mr-auto">{label(column)}</span>
                {([-1, 1] as const).map((by) => (
                  <Button
                    key={by}
                    variant="secondary"
                    size="compact"
                    aria-label={t(
                      by < 0
                        ? "modules.definitionWrites.moveUp"
                        : "modules.definitionWrites.moveDown",
                      { name: label(column) },
                    )}
                    isDisabled={by < 0 ? index === 0 : index === draft.columns.length - 1}
                    onPress={() => move(index, by)}
                  >
                    {by < 0 ? "↑" : "↓"}
                  </Button>
                ))}
              </li>
            ))}
          </ol>

          <h2 className="font-semibold">{t("modules.definitionWrites.filters")}</h2>
          {draft.criteria ? (
            <CriteriaEditor
              module={module}
              fields={fields}
              users={users}
              draft={draft.criteria}
              onChange={(criteria) => update({ criteria })}
            />
          ) : (
            <div className="space-y-3">
              <p>{t("modules.definitionWrites.complexFilter")}</p>
              <Button
                variant="secondary"
                size="compact"
                onPress={() => update({ criteria: EMPTY_CRITERIA })}
              >
                {t("reports.builder.replaceFilters")}
              </Button>
            </div>
          )}

          <h2 className="font-semibold">{t("reports.builder.grouping")}</h2>
          {draft.grouping.map((group, index) => {
            const count = index + 1;
            const replace = (next: ReportGroup) =>
              update({ grouping: draft.grouping.map((item, at) => (at === index ? next : item)) });
            return (
              <div key={group.field} className="flex flex-wrap items-center gap-3">
                <select
                  className={controlClass}
                  aria-label={t("reports.builder.groupLevel", { count })}
                  value={group.field}
                  onChange={(event) => {
                    const field = find(event.target.value);
                    if (field) replace(groupOn(field, group.direction, group.unit));
                  }}
                >
                  {fieldOptions(
                    groupable.filter(
                      (field) =>
                        field.apiName === group.field ||
                        !draft.grouping.some((other) => other.field === field.apiName),
                    ),
                  )}
                </select>
                {group.unit && (
                  <select
                    className={controlClass}
                    aria-label={t("reports.builder.groupUnit", { count })}
                    value={group.unit}
                    onChange={(event) =>
                      replace({ ...group, unit: event.target.value as ReportDateUnit })
                    }
                  >
                    {UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {t(`reports.unit.${unit}`)}
                      </option>
                    ))}
                  </select>
                )}
                {directionSelect(
                  t("reports.builder.groupDirection", { count }),
                  group.direction,
                  (direction) => replace({ ...group, direction }),
                )}
                <Button
                  variant="ghost"
                  aria-label={t("reports.builder.removeGroup", { count })}
                  onPress={() => update({ grouping: without(draft.grouping, index) })}
                >
                  {t("modules.definitionWrites.remove")}
                </Button>
              </div>
            );
          })}
          <Button
            variant="ghost"
            isDisabled={draft.grouping.length >= MAX_GROUPS || !freeGroup}
            onPress={() =>
              freeGroup && update({ grouping: [...draft.grouping, groupOn(freeGroup, "asc")] })
            }
          >
            {t("reports.builder.addGroup")}
          </Button>

          {numeric.length > 0 && (
            <>
              <h2 className="font-semibold">{t("reports.builder.summaries")}</h2>
              <p className="text-text-muted">{t("reports.builder.summariesHint")}</p>
              {draft.aggregates.map((item, index) => {
                const count = index + 1;
                const replace = (next: ReportAggregate) =>
                  update({
                    aggregates: draft.aggregates.map((other, at) => (at === index ? next : other)),
                  });
                // The same summary twice says nothing new, and the server refuses it.
                const taken = (next: ReportAggregate) =>
                  draft.aggregates.some((other, at) => at !== index && sameSummary(other, next));
                return (
                  <div
                    key={`${item.function} ${item.field}`}
                    className="flex flex-wrap items-center gap-3"
                  >
                    <select
                      className={controlClass}
                      aria-label={t("reports.builder.summaryFunction", { count })}
                      value={item.function}
                      onChange={(event) =>
                        replace({
                          ...item,
                          function: event.target.value as ReportAggregateFunction,
                        })
                      }
                    >
                      {FUNCTIONS.map((name) => (
                        <option
                          key={name}
                          value={name}
                          disabled={taken({ ...item, function: name })}
                        >
                          {t(`reports.function.${name}`)}
                        </option>
                      ))}
                    </select>
                    <select
                      className={controlClass}
                      aria-label={t("reports.builder.summaryField", { count })}
                      value={item.field}
                      onChange={(event) => replace({ ...item, field: event.target.value })}
                    >
                      {numeric.map((field) => (
                        <option
                          key={field.apiName}
                          value={field.apiName}
                          disabled={taken({ ...item, field: field.apiName })}
                        >
                          {labelOf(field)}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="ghost"
                      aria-label={t("reports.builder.removeSummary", { count })}
                      onPress={() => update({ aggregates: without(draft.aggregates, index) })}
                    >
                      {t("modules.definitionWrites.remove")}
                    </Button>
                  </div>
                );
              })}
              <Button
                variant="ghost"
                isDisabled={draft.aggregates.length >= MAX_SUMMARIES || !freeSummary}
                onPress={() =>
                  freeSummary && update({ aggregates: [...draft.aggregates, freeSummary] })
                }
              >
                {t("reports.builder.addSummary")}
              </Button>
            </>
          )}

          <h2 className="font-semibold">{t("reports.builder.sort")}</h2>
          <div className="flex flex-wrap items-center gap-3">
            <select
              className={controlClass}
              aria-label={t("reports.builder.sort")}
              value={draft.sort?.field ?? ""}
              onChange={(event) =>
                update({
                  sort: event.target.value
                    ? { field: event.target.value, direction: draft.sort?.direction ?? "asc" }
                    : null,
                })
              }
            >
              <option value="">{t("reports.builder.none")}</option>
              {fieldOptions(byLabel(fields))}
            </select>
            {draft.sort &&
              directionSelect(
                t("reports.builder.sortDirection"),
                draft.sort.direction,
                (direction) => draft.sort && update({ sort: { ...draft.sort, direction } }),
              )}
          </div>
        </div>
      </fieldset>
      {preview && (
        <section className="m-5" aria-label={t("modules.definitionWrites.results")}>
          <p className="mb-4 font-semibold">
            {t("modules.definitionWrites.total", { count: preview.rowCount })}
          </p>
          <ReportTable result={preview} />
        </section>
      )}
    </section>
  );
}
