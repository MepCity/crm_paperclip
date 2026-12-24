"use client";

import type { FieldDefinition } from "@crm/core/records";
import { isScorable } from "@crm/core/records/scoring";
import {
  MEASURES,
  type Measure,
  type SegmentLabel,
  STANDARD_LABELS,
  standardRanges,
} from "@crm/core/records/segmentation";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import { controlClass } from "@/modules/automation-rules/controls";
import { type ConditionDraft, newKey } from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";

/** Parts of every form that scores by recency, frequency and monetary value. */

export const ALL: ConditionDraft = { all: true, rows: [], pattern: "" };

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

/** All records of a module, or those that meet conditions. */
export function RecordRows({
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

export type Bounds = Record<Measure, (number | null)[]>;
export const boundsFor = (maxScore: number, now: Bounds): Bounds => {
  const fit = (list: (number | null)[]) =>
    Array.from({ length: maxScore - 1 }, (_, index) => list[index] ?? null);
  return {
    recency: fit(now.recency),
    frequency: fit(now.frequency),
    monetary: fit(now.monetary),
  };
};

/** The known labels in the language of the reader. */
export function useStandardLabels() {
  const t = useUiTranslations();
  return (maxScore: number): SegmentLabel[] =>
    STANDARD_LABELS.map((id) => ({
      id,
      name: t(`segmentation.standard.${id}`),
      ...standardRanges(id, maxScore),
    }));
}

/** The labels on another scale: known ones get their ranges there, others are cut to it. */
export function rescaled(
  labels: readonly SegmentLabel[],
  maxScore: number,
  known: readonly SegmentLabel[],
): SegmentLabel[] {
  const squeeze = ([from, to]: SegmentLabel[Measure]): [number, number] => [
    Math.min(from, maxScore),
    Math.min(to, maxScore),
  ];
  return labels.map((label) => {
    const ready = known.find(({ id }) => id === label.id);
    return ready
      ? { ...ready, name: label.name }
      : {
          ...label,
          recency: squeeze(label.recency),
          frequency: squeeze(label.frequency),
          monetary: squeeze(label.monetary),
        };
  });
}

const scoresDown = (maxScore: number) =>
  Array.from({ length: maxScore }, (_, index) => maxScore - index);

/** What every score asks for, entered by hand. */
export function BoundsTable({
  maxScore,
  bounds,
  onChange,
}: {
  maxScore: number;
  bounds: Bounds;
  onChange(bounds: Bounds): void;
}) {
  const t = useUiTranslations();
  const scores = scoresDown(maxScore);
  return (
    <table className="text-md">
      <thead>
        <tr className="text-left text-sm text-text-muted">
          <th className="pr-6">{t("segmentation.scoreColumn")}</th>
          {MEASURES.map((measure) => (
            <th key={measure} className="pr-6">
              {t(`segmentation.measure.${measure}`)}
              <span className="block font-normal">
                {t(measure === "recency" ? "segmentation.atMostDays" : "segmentation.atLeast")}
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
                      onChange({
                        ...bounds,
                        [measure]: bounds[measure].map((old, at) => (at === index ? value : old)),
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
  );
}

/** Names of the labels and the scores each of them takes. */
export function LabelRanges({
  labels,
  maxScore,
  max,
  words = "segmentation",
  onChange,
}: {
  labels: readonly SegmentLabel[];
  maxScore: number;
  max: number;
  /** The texts that call them segments or labels. */
  words?: "segmentation" | "abm";
  onChange(labels: SegmentLabel[]): void;
}) {
  const t = useUiTranslations();
  const scores = scoresDown(maxScore);
  const setLabel = (id: string, patch: Partial<SegmentLabel>) =>
    onChange(labels.map((label) => (label.id === id ? { ...label, ...patch } : label)));
  return (
    <>
      {labels.length === 0 && <p className="text-text-muted">{t(`${words}.noLabels`)}</p>}
      <ul className="space-y-2">
        {labels.map((label, index) => (
          <li key={label.id} className="flex flex-wrap items-center gap-4">
            <input
              className={`${controlClass} w-64`}
              aria-label={t(`${words}.labelName`, { number: index + 1 })}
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
              aria-label={t(`${words}.removeLabel`, { name: label.name })}
              onPress={() => onChange(labels.filter(({ id }) => id !== label.id))}
            >
              {t("criteria.remove")}
            </Button>
          </li>
        ))}
      </ul>
      <Button
        variant="secondary"
        isDisabled={labels.length >= max}
        onPress={() => {
          const range: [number, number] = [1, maxScore];
          onChange([
            ...labels,
            { id: newKey(), name: "", recency: range, frequency: range, monetary: range },
          ]);
        }}
      >
        {t(`${words}.addLabel`)}
      </Button>
      {labels.length >= max && (
        <p className="text-sm text-text-muted">{t(`${words}.labelsFull`, { max })}</p>
      )}
    </>
  );
}
