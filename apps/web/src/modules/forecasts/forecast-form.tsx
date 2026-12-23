"use client";

import type { Forecast } from "@crm/core/forecasts";
import {
  type ForecastMeasure,
  type ForecastSettings,
  type ForecastUnit,
  YEARS_AHEAD,
  YEARS_BACK,
} from "@crm/core/forecasts/model";
import { type ForecastNode, forecastNodes, SCOPE_NODE } from "@crm/core/forecasts/tree";
import { fiscalSpan, fiscalSpanOf, periodsPerYear, shiftFiscalSpan } from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import type { ValueUser } from "@/components/records/criteria/value-input";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { moduleTabPath } from "@/lib/crm-paths";
import { HierarchyTable } from "./hierarchy-table";
import { useForecastLabels } from "./labels";
import type { ForecastActions } from "./port";
import { Refusal } from "./refusal";
import {
  changedTargets,
  hasMismatch,
  peerDrafts,
  type TargetDrafts,
  withDrafts,
} from "./target-drafts";
import { useForecastAction } from "./use-forecast-action";

export function ForecastForm({
  orgSlug,
  settings,
  hierarchy,
  currency,
  today,
  fields,
  users,
  mode,
  source,
  actions,
}: {
  orgSlug: string;
  settings: ForecastSettings;
  hierarchy: ForecastNode;
  /** Code of the home currency. */
  currency: string;
  /** The current day in the organization's time zone. */
  today: string;
  fields: readonly FieldDefinition[];
  users: readonly ValueUser[];
  mode: "create" | "clone" | "edit";
  /** The forecast being changed or copied. */
  source?: Forecast | undefined;
  actions: Pick<ForecastActions, "create" | "update">;
}) {
  const labels = useForecastLabels();
  const { t, format, fiscalYear } = labels;
  const router = useRouter();
  const ids = { type: useId(), unit: useId(), year: useId(), number: useId() };
  const measures: ForecastMeasure[] = [
    ...(settings.revenueField ? (["revenue"] as const) : []),
    ...(settings.quantity ? (["quantity"] as const) : []),
  ];
  const thisYear = fiscalSpanOf(fiscalYear, "year", today).year;
  const [draft, setDraft] = useState(() => {
    // A copy is for the period after the copied one.
    const span =
      source && mode === "clone"
        ? shiftFiscalSpan(fiscalYear, source, 1)
        : (source ?? fiscalSpanOf(fiscalYear, "period", today));
    return {
      measure:
        source && measures.includes(source.measure) ? source.measure : (measures[0] ?? "revenue"),
      unit: (source?.unit ?? "period") as ForecastUnit,
      year: Math.min(span.year, thisYear + YEARS_AHEAD),
      number: span.number,
      name: source?.name ?? "",
      some: Boolean(source?.criteria),
      criteria: draftFromCriteria(source?.criteria ?? null, format.timeZone),
    };
  });
  const [drafts, setDrafts] = useState<TargetDrafts>(() => {
    if (!source || mode !== "clone" || source.model !== settings.model) return {};
    const copied = new Map(
      [...forecastNodes(source.tree)].map((node) => [node.id, node.target.amount]),
    );
    return Object.fromEntries(
      [...forecastNodes(hierarchy)].flatMap((node) => {
        const amount = copied.get(node.id);
        return node.editable && amount !== undefined && amount !== null ? [[node.id, amount]] : [];
      }),
    );
  });
  const [changed, keep] = useChanged({ draft, drafts });
  const unsaved = useUnsavedChanges(changed);
  const { pending, failure, run, clear } = useForecastAction({ leaves: true });
  const update = (patch: Partial<typeof draft>) => {
    clear();
    setDraft({ ...draft, ...patch });
  };
  const root = withDrafts(hierarchy, drafts, settings.model);
  const targets = changedTargets(hierarchy, drafts);
  const last = draft.unit === "quarter" ? 4 : periodsPerYear(fiscalYear);
  const name = draft.name.trim();
  const ready =
    name !== "" &&
    targets !== null &&
    (!draft.some ||
      (draft.criteria !== null &&
        draft.criteria.rows.length > 0 &&
        isDraftComplete(draft.criteria, fields)));
  // Conditions the editor cannot draw stay as they are until they are replaced.
  const criteria = !draft.some
    ? null
    : draft.criteria
      ? criteriaFromDraft(draft.criteria)
      : (source?.criteria ?? null);
  const list = moduleTabPath(orgSlug, "Forecasts");
  const back = mode === "edit" && source ? `${list}/${source.id}` : list;

  async function save() {
    if (targets === null) return;
    const saved =
      mode === "edit" && source
        ? await run(() => actions.update(source.id, { name, criteria }))
        : await run(() =>
            actions.create({
              name,
              measure: draft.measure,
              unit: draft.unit,
              year: draft.year,
              number: draft.number,
              criteria,
              targets,
            }),
          );
    if (saved === false) return;
    keep({ draft, drafts });
    await unsaved.settle();
    router.push(typeof saved === "string" ? `${list}/${saved}` : back);
  }

  return (
    <form
      aria-label={t(mode === "edit" ? "forecasts.edit" : "forecasts.create")}
      className="min-h-full space-y-6 bg-surface p-6 text-text"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void save();
      }}
    >
      {unsaved.dialog}
      {mode !== "edit" && (
        <div className="flex flex-wrap gap-4">
          <p className="flex flex-col gap-1">
            <label htmlFor={ids.type}>{t("forecasts.type")}</label>
            <select
              id={ids.type}
              className={controlClass}
              value={draft.measure}
              onChange={(event) => update({ measure: event.target.value as ForecastMeasure })}
            >
              {measures.map((measure) => (
                <option key={measure} value={measure}>
                  {t(`forecasts.measure.${measure}`)}
                </option>
              ))}
            </select>
          </p>
          <p className="flex flex-col gap-1">
            <label htmlFor={ids.unit}>{t("forecasts.period")}</label>
            <select
              id={ids.unit}
              className={controlClass}
              value={draft.unit}
              onChange={(event) => {
                const unit: ForecastUnit = event.target.value === "quarter" ? "quarter" : "period";
                // The same days in the other length.
                const { from } = fiscalSpan(fiscalYear, draft.unit, draft.year, draft.number);
                update({ unit, number: fiscalSpanOf(fiscalYear, unit, from).number });
              }}
            >
              {(["period", "quarter"] as const).map((unit) => (
                <option key={unit} value={unit}>
                  {labels.unit(unit)}
                </option>
              ))}
            </select>
          </p>
          <p className="flex flex-col gap-1">
            <label htmlFor={ids.year}>{t("forecasts.year")}</label>
            <select
              id={ids.year}
              className={controlClass}
              value={draft.year}
              onChange={(event) => update({ year: Number(event.target.value) })}
            >
              {Array.from(
                { length: YEARS_BACK + YEARS_AHEAD + 1 },
                (_, index) => thisYear - YEARS_BACK + index,
              ).map((year) => (
                <option key={year} value={year}>
                  {labels.year(year)}
                </option>
              ))}
            </select>
          </p>
          <p className="flex flex-col gap-1">
            <label htmlFor={ids.number}>{labels.which(draft.unit)}</label>
            <select
              id={ids.number}
              className={controlClass}
              value={draft.number}
              onChange={(event) => update({ number: Number(event.target.value) })}
            >
              {Array.from({ length: last }, (_, index) => index + 1).map((number) => (
                <option key={number} value={number}>
                  {labels.span({ ...draft, number })}
                </option>
              ))}
            </select>
          </p>
        </div>
      )}
      <div className="max-w-md">
        <TextField
          label={t("forecasts.name")}
          isRequired
          maxLength={100}
          value={draft.name}
          onChange={(next) => update({ name: next })}
          description={t("forecasts.nameHelp", { name: labels.title({ ...draft, name }) })}
        />
      </div>
      <div className="space-y-3">
        <RadioGroup
          label={t("forecasts.deals")}
          value={draft.some ? "some" : "all"}
          onChange={(value) => update({ some: value === "some" })}
          options={[
            { value: "all", label: t("forecasts.allDeals") },
            { value: "some", label: t("forecasts.someDeals") },
          ]}
        />
        {draft.some &&
          (draft.criteria ? (
            <CriteriaEditor
              module="Deals"
              fields={fields}
              users={users}
              draft={draft.criteria}
              onChange={(next) => update({ criteria: next })}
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
          ))}
      </div>
      {mode !== "edit" && (
        <section aria-label={t("forecasts.targets")} className="space-y-2">
          <h2 className="font-semibold">{t("forecasts.targets")}</h2>
          <p className="text-sm text-text-muted">{t("forecasts.targetsHelp")}</p>
          <HierarchyTable
            root={root}
            hierarchy={settings.hierarchy}
            measure={draft.measure}
            currency={currency}
            categories={settings.categories}
            editing
            onTarget={(node, value) => setDrafts({ ...drafts, [node]: value })}
            onPeers={(node) =>
              setDrafts({ ...drafts, ...peerDrafts(root, node, drafts[node] ?? null) })
            }
          />
          {root.id !== SCOPE_NODE && hasMismatch(root) && (
            <p role="status" className="text-sm text-warning">
              {t("forecasts.mismatchSave")}
            </p>
          )}
        </section>
      )}
      <Refusal failure={failure} />
      <footer className="flex gap-3">
        <Button type="submit" isPending={pending} isDisabled={!ready}>
          {t("common.actions.save")}
        </Button>
        <Button variant="secondary" isDisabled={pending} onPress={() => router.push(back)}>
          {t("common.actions.cancel")}
        </Button>
      </footer>
    </form>
  );
}
