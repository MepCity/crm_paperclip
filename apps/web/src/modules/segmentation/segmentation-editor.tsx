"use client";

import type { FieldDefinition } from "@crm/core/records";
import { isScorable } from "@crm/core/records/scoring";
import {
  MEASURES,
  type Measure,
  SEGMENTATION_LIMITS,
  type Segmentation,
  type SegmentationInput,
  type SegmentChoice,
  type SegmentLabel,
  STANDARD_LABELS,
  standardRanges,
} from "@crm/core/records/segmentation";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import {
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
  newKey,
} from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import { type SaveResult, saveSegmentation } from "./actions";

const SCALES = [3, 4, 5] as const;
const ALL: ConditionDraft = { all: true, rows: [], pattern: "" };
const COUNT = "";
const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";

/** A number that may have decimals; an empty box is `null`. */
function Bound({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange(value: number | null): void;
}) {
  return (
    <input
      type="number"
      step="any"
      aria-label={label}
      className={`${controlClass} w-32`}
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
    />
  );
}

function Records({
  module,
  fields,
  users,
  draft,
  onChange,
}: {
  module: string;
  fields: readonly FieldDefinition[];
  users: readonly Named[];
  draft: ConditionDraft;
  onChange(draft: ConditionDraft): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  return (
    <fieldset className="space-y-3">
      <legend className="pb-1 text-sm text-text-muted">
        {t("segmentation.whichRecords", { module: display.getModulePlural(module) })}
      </legend>
      {[true, false].map((all) => (
        <label key={String(all)} className="mr-6 inline-flex items-center gap-2 text-md">
          <input
            type="radio"
            checked={draft.all === all}
            onChange={() => onChange(all ? { ...draft, all } : withRow({ ...ALL, all }))}
          />
          {t(all ? "segmentation.allRecords" : "segmentation.someRecords")}
        </label>
      ))}
      {!draft.all && (
        <CriteriaRows
          choices={{ module, fields: fields.filter(isScorable), users }}
          draft={draft}
          onChange={onChange}
        />
      )}
    </fieldset>
  );
}

type Draft = Omit<SegmentationInput, "criteria" | "sourceCriteria" | "bounds">;
type Bounds = Record<Measure, (number | null)[]>;
const boundsFor = (maxScore: number, now: Bounds): Bounds => {
  const fit = (list: (number | null)[]) =>
    Array.from({ length: maxScore - 1 }, (_, index) => list[index] ?? null);
  return {
    recency: fit(now.recency),
    frequency: fit(now.frequency),
    monetary: fit(now.monetary),
  };
};

export function SegmentationEditor({
  orgSlug,
  choices,
  fields,
  users,
  segmentation,
}: {
  orgSlug: string;
  choices: readonly SegmentChoice[];
  fields: Readonly<Record<string, readonly FieldDefinition[]>>;
  users: readonly Named[];
  segmentation?: Segmentation;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const list = `/crm/${orgSlug}/settings/segmentation`;
  const standard = (maxScore: number): SegmentLabel[] =>
    STANDARD_LABELS.map((id) => ({
      id,
      name: t(`segmentation.standard.${id}`),
      ...standardRanges(id, maxScore),
    }));
  /** The first choices below a module, or below a module and what is counted for it. */
  const firstOf = (module: string, sourceName?: string) => {
    const choice = choices.find((item) => item.module === module);
    const source =
      choice?.sources.find((item) => item.module === (sourceName ?? "Deals")) ?? choice?.sources[0];
    return {
      module,
      source: source?.module ?? "",
      link: source?.links[0] ?? "",
      recencyField: source?.dates.find((name) => name === "Closing_Date") ?? source?.dates[0] ?? "",
      frequencyField: null,
      monetaryField:
        source?.amounts.find((name) => name === "Amount" || name === "Grand_Total") ??
        source?.amounts[0] ??
        "",
    };
  };
  const [draft, setDraft] = useState<Draft>(() => {
    if (segmentation) return segmentation;
    const module = choices.find((item) => item.module === "Contacts") ?? choices[0];
    return {
      ...{ name: "", description: "", maxScore: 5, method: "automatic" },
      ...firstOf(module?.module ?? ""),
      labels: standard(5),
    };
  });
  const [criteria, setCriteria] = useState(() =>
    segmentation?.criteria ? conditionDraft(segmentation.criteria) : ALL,
  );
  const [sourceCriteria, setSourceCriteria] = useState(() =>
    segmentation?.sourceCriteria ? conditionDraft(segmentation.sourceCriteria) : ALL,
  );
  const [bounds, setBounds] = useState<Bounds>(() =>
    boundsFor(draft.maxScore, segmentation?.bounds ?? { recency: [], frequency: [], monetary: [] }),
  );
  const [result, setResult] = useState<SaveResult | null>(null);
  const [calling, setCalling] = useState(false);
  const [refreshing, refresh] = useTransition();
  const busy = calling || refreshing;
  const values = [draft, criteria, sourceCriteria, bounds];
  const [changed, keep] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  const set = (patch: Partial<Draft>) => setDraft((now) => ({ ...now, ...patch }));

  const choice = choices.find(({ module }) => module === draft.module);
  const source = choice?.sources.find(({ module }) => module === draft.source);
  const fieldOptions = (module: string, names: readonly string[]) =>
    names.map((id) => {
      const field = fields[module]?.find(({ apiName }) => apiName === id);
      return { id, label: field ? display.getFieldLabel(module, field) : id };
    });
  const moduleOptions = (names: readonly string[]) =>
    names.map((id) => ({ id, label: display.getModulePlural(id) }));
  const setLabel = (id: string, patch: Partial<SegmentLabel>) =>
    set({
      labels: draft.labels.map((label) => (label.id === id ? { ...label, ...patch } : label)),
    });
  const changeModule = (module: string, sourceName?: string) => {
    set(firstOf(module, sourceName));
    if (module !== draft.module) setCriteria(ALL);
    setSourceCriteria(ALL);
  };
  const rescale = (maxScore: number) => {
    const squeeze = ([from, to]: SegmentLabel[Measure]): [number, number] => [
      Math.min(from, maxScore),
      Math.min(to, maxScore),
    ];
    const known = standard(maxScore);
    set({
      maxScore,
      labels: draft.labels.map((label) => {
        const ready = known.find(({ id }) => id === label.id);
        return ready
          ? { ...ready, name: label.name }
          : {
              ...label,
              recency: squeeze(label.recency),
              frequency: squeeze(label.frequency),
              monetary: squeeze(label.monetary),
            };
      }),
    });
    setBounds(boundsFor(maxScore, bounds));
  };

  async function save() {
    const { name, description, module, link, recencyField, frequencyField, monetaryField } = draft;
    const { maxScore, method, labels } = draft;
    setCalling(true);
    setResult(null);
    const outcome = await saveSegmentation(
      orgSlug,
      {
        ...{ name, description, module, source: draft.source, link },
        ...{ recencyField, frequencyField, monetaryField, maxScore, method, labels },
        criteria: criteria.all ? null : conditionCriteria(criteria),
        sourceCriteria: sourceCriteria.all ? null : conditionCriteria(sourceCriteria),
        bounds: method === "manual" ? bounds : { recency: [], frequency: [], monetary: [] },
      } as SegmentationInput,
      segmentation && { id: segmentation.id, revision: segmentation.revision },
    ).catch((): SaveResult => ({ status: "error", message: t("common.error") }));
    setCalling(false);
    setResult(outcome);
    if (outcome.status !== "success") return;
    keep(values);
    if (segmentation) refresh(() => router.refresh());
    else {
      await unsaved.settle();
      router.push(list);
      router.refresh();
    }
  }
  const place = (path: string) =>
    path === "criteria" || path === "sourceCriteria" || path === "bounds"
      ? t(`segmentation.place.${path}`)
      : undefined;
  const scores = Array.from({ length: draft.maxScore }, (_, index) => draft.maxScore - index);

  return (
    <div className="space-y-4">
      {unsaved.dialog}
      <header className={panel}>
        <Link href={list}>{t("segmentation.back")}</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="grow text-xl font-semibold text-text">
            {t(segmentation ? "segmentation.edit" : "segmentation.new")}
          </h2>
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => leaveOpenForms(() => router.push(list))}
          >
            {t("segmentation.cancel")}
          </Button>
          <Button isDisabled={busy} onPress={() => void save()}>
            {t(busy ? "segmentation.saving" : "segmentation.save")}
          </Button>
        </div>
        <Problems state={result} place={place} />
        {result?.status === "success" && (
          <p role="status" className="text-sm">
            {t("segmentation.saved")}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Labeled label={t("segmentation.name")}>
            <input
              className={controlClass}
              value={draft.name}
              maxLength={SEGMENTATION_LIMITS.name}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("segmentation.description")}>
            <input
              className={controlClass}
              value={draft.description}
              maxLength={SEGMENTATION_LIMITS.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </Labeled>
        </div>
      </header>

      <section aria-label={t("segmentation.who")} className={panel}>
        <h3 className="text-lg font-semibold">{t("segmentation.who")}</h3>
        {segmentation ? (
          <p className="text-md">{display.getModulePlural(draft.module)}</p>
        ) : (
          <div className="max-w-xs">
            <Choice
              label={t("segmentation.module")}
              value={draft.module}
              options={moduleOptions(choices.map(({ module }) => module))}
              onChange={(module) => changeModule(module)}
            />
          </div>
        )}
        <Records
          key={draft.module}
          module={draft.module}
          fields={fields[draft.module] ?? []}
          users={users}
          draft={criteria}
          onChange={setCriteria}
        />
      </section>

      <section aria-label={t("segmentation.what")} className={panel}>
        <h3 className="text-lg font-semibold">{t("segmentation.what")}</h3>
        {segmentation ? (
          <p className="text-md">{display.getModulePlural(draft.source)}</p>
        ) : (
          <div className="flex flex-wrap gap-4">
            <Choice
              label={t("segmentation.source")}
              value={draft.source}
              options={moduleOptions(choice?.sources.map(({ module }) => module) ?? [])}
              onChange={(name) => changeModule(draft.module, name)}
            />
            <Choice
              label={t("segmentation.link")}
              value={draft.link}
              options={fieldOptions(draft.source, source?.links ?? [])}
              onChange={(link) => set({ link })}
            />
          </div>
        )}
        <p className="text-sm text-text-muted">{t("segmentation.fixed")}</p>
        <Records
          key={draft.source}
          module={draft.source}
          fields={fields[draft.source] ?? []}
          users={users}
          draft={sourceCriteria}
          onChange={setSourceCriteria}
        />
      </section>

      <section aria-label={t("segmentation.measures")} className={panel}>
        <h3 className="text-lg font-semibold">{t("segmentation.measures")}</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1">
            <Choice
              label={t("segmentation.measure.recency")}
              value={draft.recencyField}
              options={fieldOptions(draft.source, source?.dates ?? [])}
              onChange={(recencyField) => set({ recencyField })}
            />
            <p className="text-sm text-text-muted">{t("segmentation.recencyHint")}</p>
          </div>
          <Choice
            label={t("segmentation.measure.frequency")}
            value={draft.frequencyField ?? COUNT}
            options={[
              {
                id: COUNT,
                label: t("segmentation.countRecords", {
                  module: display.getModulePlural(draft.source),
                }),
              },
              ...fieldOptions(draft.module, choice?.numbers ?? []),
            ]}
            onChange={(name) => set({ frequencyField: name || null })}
          />
          <div className="space-y-1">
            <Choice
              label={t("segmentation.measure.monetary")}
              value={draft.monetaryField}
              options={fieldOptions(draft.source, source?.amounts ?? [])}
              onChange={(monetaryField) => set({ monetaryField })}
            />
            <p className="text-sm text-text-muted">{t("segmentation.monetaryHint")}</p>
          </div>
        </div>
        <p className="text-sm text-text-muted">{t("segmentation.rules")}</p>
      </section>

      <section aria-label={t("segmentation.scoring")} className={panel}>
        <h3 className="text-lg font-semibold">{t("segmentation.scoring")}</h3>
        <div className="flex flex-wrap gap-4">
          <Choice
            label={t("segmentation.scale")}
            value={String(draft.maxScore)}
            options={SCALES.map((max) => ({
              id: String(max),
              label: t("segmentation.scaleOption", { max }),
            }))}
            onChange={(max) => rescale(Number(max))}
          />
          <Choice
            label={t("segmentation.method")}
            value={draft.method}
            options={(["automatic", "manual"] as const).map((id) => ({
              id,
              label: t(`segmentation.${id}`),
            }))}
            onChange={(method) => set({ method })}
          />
        </div>
        <p className="text-sm text-text-muted">
          {draft.method === "automatic"
            ? t("segmentation.automaticHint", { max: draft.maxScore })
            : t("segmentation.manualHint")}{" "}
          {segmentation && t("segmentation.rescale")}
        </p>
        {draft.method === "manual" && (
          <table className="text-md">
            <thead>
              <tr className="text-left text-sm text-text-muted">
                <th className="pr-6 font-medium">{t("segmentation.scoreColumn")}</th>
                {MEASURES.map((measure) => (
                  <th key={measure} className="pr-6 font-medium">
                    {t(`segmentation.measure.${measure}`)}
                    <span className="block font-normal">
                      {t(
                        measure === "recency" ? "segmentation.atMostDays" : "segmentation.atLeast",
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scores.map((score, index) => (
                <tr key={score}>
                  <td className="py-1 pr-6">{score}</td>
                  {MEASURES.map((measure) => (
                    <td key={measure} className="py-1 pr-6">
                      {score === 1 ? (
                        <span className="text-text-muted">{t("segmentation.restScore")}</span>
                      ) : (
                        <Bound
                          label={t("segmentation.boundOf", {
                            measure: t(`segmentation.measure.${measure}`),
                            score,
                          })}
                          value={bounds[measure][index] ?? null}
                          onChange={(value) =>
                            setBounds({
                              ...bounds,
                              [measure]: bounds[measure].map((old, at) =>
                                at === index ? value : old,
                              ),
                            })
                          }
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label={t("segmentation.labels")} className={panel}>
        <h3 className="text-lg font-semibold">{t("segmentation.labels")}</h3>
        <p className="text-sm text-text-muted">{t("segmentation.labelsHint")}</p>
        {draft.labels.length === 0 && (
          <p className="text-text-muted">{t("segmentation.noLabels")}</p>
        )}
        <ul className="space-y-2">
          {draft.labels.map((label, index) => (
            <li key={label.id} className="flex flex-wrap items-center gap-4">
              <input
                className={`${controlClass} w-64`}
                aria-label={t("segmentation.labelName", { number: index + 1 })}
                value={label.name}
                maxLength={50}
                onChange={(event) => setLabel(label.id, { name: event.target.value })}
              />
              {MEASURES.map((measure) => {
                const [from, to] = label[measure];
                const name = t(`segmentation.measure.${measure}`);
                const pick = (key: "rangeFrom" | "rangeTo", value: number, at: 0 | 1) => (
                  <select
                    className={`${controlClass} w-16`}
                    aria-label={t(`segmentation.${key}`, { measure: name, name: label.name })}
                    value={value}
                    onChange={(event) => {
                      const next: [number, number] = [from, to];
                      next[at] = Number(event.target.value);
                      setLabel(label.id, { [measure]: next });
                    }}
                  >
                    {[...scores].reverse().map((score) => (
                      <option key={score}>{score}</option>
                    ))}
                  </select>
                );
                return (
                  <span key={measure} className="inline-flex items-center gap-1 text-sm">
                    {name} {pick("rangeFrom", from, 0)} – {pick("rangeTo", to, 1)}
                  </span>
                );
              })}
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("segmentation.removeLabel", { name: label.name })}
                onPress={() => set({ labels: draft.labels.filter(({ id }) => id !== label.id) })}
              >
                {t("criteria.remove")}
              </Button>
            </li>
          ))}
        </ul>
        <Button
          variant="secondary"
          isDisabled={draft.labels.length >= SEGMENTATION_LIMITS.labels}
          onPress={() => {
            const range: [number, number] = [1, draft.maxScore];
            set({
              labels: [
                ...draft.labels,
                { id: newKey(), name: "", recency: range, frequency: range, monetary: range },
              ],
            });
          }}
        >
          {t("segmentation.addLabel")}
        </Button>
        {draft.labels.length >= SEGMENTATION_LIMITS.labels && (
          <p className="text-sm text-text-muted">
            {t("segmentation.labelsFull", { max: SEGMENTATION_LIMITS.labels })}
          </p>
        )}
      </section>
    </div>
  );
}
