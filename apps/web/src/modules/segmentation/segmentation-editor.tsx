"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  SEGMENTATION_LIMITS,
  type Segmentation,
  type SegmentationInput,
  type SegmentChoice,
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
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { conditionCriteria, conditionDraft } from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import { type SaveResult, saveSegmentation } from "./actions";
import {
  ALL,
  type Bounds,
  BoundsTable,
  boundsFor,
  LabelRanges,
  RecordRows,
  rescaled,
  useStandardLabels,
} from "./score-parts";

const COUNT = "";
const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";

type Draft = Omit<SegmentationInput, "criteria" | "sourceCriteria" | "bounds">;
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
  const standard = useStandardLabels();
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
  const changeModule = (module: string, sourceName?: string) => {
    set(firstOf(module, sourceName));
    if (module !== draft.module) setCriteria(ALL);
    setSourceCriteria(ALL);
  };
  const rescale = (maxScore: number) => {
    set({ maxScore, labels: rescaled(draft.labels, maxScore, standard(maxScore)) });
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
        <RecordRows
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
        <RecordRows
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
            options={[3, 4, 5].map((max) => ({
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
          <BoundsTable maxScore={draft.maxScore} bounds={bounds} onChange={setBounds} />
        )}
      </section>

      <section aria-label={t("segmentation.labels")} className={panel}>
        <h3 className="text-lg font-semibold">{t("segmentation.labels")}</h3>
        <p className="text-sm text-text-muted">{t("segmentation.labelsHint")}</p>
        <LabelRanges
          labels={draft.labels}
          maxScore={draft.maxScore}
          max={SEGMENTATION_LIMITS.labels}
          onChange={(labels) => set({ labels })}
        />
      </section>
    </div>
  );
}
