"use client";

import { isClosed } from "@crm/core/masking/model";
import {
  DEFAULT_IDENTIFIERS,
  type FinderDetail,
  type PathFinderTouchpoint,
  TOUCHPOINT_TYPES,
  type TouchpointModule,
  type TrackingStage,
} from "@crm/core/path-finder/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Link } from "@/components/ui/link";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { changeFinder, finderUrl } from "./api";
import { FinderNameFields } from "./name-fields";

type Modules = Readonly<Record<string, TouchpointModule>>;
type StageMode = "draft" | "start" | "new_version" | "override";

const fieldsOf = (module: TouchpointModule | undefined) =>
  module?.fields.filter((field) => !isClosed(field)) ?? [];

function defaultPoint(modules: Modules, module: string): PathFinderTouchpoint {
  const names = new Set(fieldsOf(modules[module]).map(({ apiName }) => apiName));
  return {
    id: crypto.randomUUID(),
    type: "record_create",
    module,
    layout: null,
    criteria: null,
    identifiers: DEFAULT_IDENTIFIERS.filter((field) => names.has(field)),
  };
}

function PointEditor({
  point,
  modules,
  index,
  onChange,
  onRemove,
}: {
  point: PathFinderTouchpoint;
  modules: Modules;
  index: number;
  onChange: (point: PathFinderTouchpoint) => void;
  onRemove?: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const module = modules[point.module];
  const fields = fieldsOf(module);
  const criteria = draftFromCriteria(point.criteria, format.timeZone) ?? EMPTY_CRITERIA;
  return (
    <fieldset className="space-y-3 rounded-md border border-border p-3">
      <legend className="px-1 font-semibold">
        {t("modules.pathFinder.pointNumber", { number: index + 1 })}
      </legend>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="block">{t("modules.pathFinder.listens")}</span>
          <select
            className={controlClass}
            value={point.type}
            onChange={(event) => {
              const type = TOUCHPOINT_TYPES.find((type) => type === event.target.value);
              if (type) onChange({ ...point, type });
            }}
          >
            {TOUCHPOINT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`modules.pathFinder.touchpoints.${type}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block">{t("modules.pathFinder.module")}</span>
          <select
            className={controlClass}
            value={point.module}
            onChange={(event) =>
              onChange({
                ...defaultPoint(modules, event.target.value),
                id: point.id,
                type: point.type,
              })
            }
          >
            {!module && <option value={point.module}>{point.module}</option>}
            {Object.entries(modules).map(([id, module]) => (
              <option key={id} value={id}>
                {display.getModulePlural(id, module.label)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block">{t("modules.pathFinder.layout")}</span>
          <select
            className={controlClass}
            value={point.layout ?? ""}
            onChange={(event) => onChange({ ...point, layout: event.target.value || null })}
          >
            <option value="">{t("modules.pathFinder.anyLayout")}</option>
            {module?.layouts.map(({ id, name }) => (
              <option key={id} value={id}>
                {display.getLayoutLabel(point.module, name)}
              </option>
            ))}
          </select>
        </label>
        <MultiSelect
          label={t("modules.pathFinder.identifiers")}
          placeholder={t("modules.pathFinder.selectIdentifiers")}
          showLabel
          options={fields.map((field) => ({
            id: field.apiName,
            label:
              field.apiName === "id"
                ? t("modules.pathFinder.recordId")
                : display.getFieldLabel(point.module, field),
          }))}
          value={point.identifiers}
          onChange={(identifiers) => {
            if (identifiers.length <= 5) onChange({ ...point, identifiers });
          }}
        />
      </div>
      <CriteriaEditor
        module={point.module}
        fields={fields}
        draft={criteria}
        onChange={(draft) => onChange({ ...point, criteria: criteriaFromDraft(draft) })}
      />
      {onRemove && (
        <Button type="button" variant="ghost" onPress={onRemove}>
          {t("modules.pathFinder.removePoint")}
        </Button>
      )}
    </fieldset>
  );
}

export function PathFinderEditor({
  orgSlug,
  finder,
  modules,
}: {
  orgSlug: string;
  finder: FinderDetail;
  modules: Modules;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [name, setName] = useState(finder.name);
  const [description, setDescription] = useState(finder.description);
  const [stages, setStages] = useState(finder.stages);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = finderUrl(orgSlug, finder.id);
  const defaultModule = Object.keys(modules)[0] ?? "";
  const names = stages.map(({ name }) => name.trim().toLowerCase());
  const active = finder.status === "active";

  function validate(mode: StageMode) {
    if (
      !name.trim() ||
      name.trim().length > 100 ||
      names.some((name) => !name || name.length > 100)
    )
      return t("modules.pathFinder.requiredNames");
    if (new Set(names).size !== names.length) return t("modules.pathFinder.uniqueStages");
    if (mode !== "draft" && !stages.some(({ end }) => end))
      return t("modules.pathFinder.endRequired");
    if (
      stages.some(({ touchpoints }) =>
        touchpoints.some((point) => {
          const fields = fieldsOf(modules[point.module]);
          const available = new Set(fields.map(({ apiName }) => apiName));
          const criteria = draftFromCriteria(point.criteria, format.timeZone);
          return (
            !fields.length ||
            !point.identifiers.length ||
            !point.identifiers.every((id) => available.has(id)) ||
            !criteria ||
            !isDraftComplete(criteria, fields)
          );
        }),
      )
    )
      return t("modules.pathFinder.invalidPoint");
    return "";
  }

  async function save(mode: StageMode) {
    const invalid = validate(mode);
    setError(invalid);
    if (invalid || busy) return;
    setBusy(true);
    try {
      await changeFinder(orgSlug, "PUT", finder.id, {
        name,
        description,
        stages,
        mode,
        updatedAt: finder.updatedAt,
      });
      router.replace(path);
      router.refresh();
    } catch {
      setError(t("modules.pathFinder.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  function updateStage(id: string, patch: Partial<TrackingStage>) {
    setStages((stages) =>
      stages.map((stage) => (stage.id === id ? { ...stage, ...patch } : stage)),
    );
  }

  function moveStage(index: number, offset: number) {
    const stage = stages[index];
    if (!stage) return;
    const next = [...stages];
    next.splice(index, 1);
    next.splice(index + offset, 0, stage);
    setStages(next);
  }

  return (
    <section
      className="space-y-5 rounded-md bg-surface p-6"
      aria-label={t("modules.pathFinder.edit")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{t("modules.pathFinder.edit")}</h2>
        <Link href={path}>{t("common.actions.cancel")}</Link>
      </div>
      <FinderNameFields {...{ name, description, setName, setDescription }} />
      {stages.map((stage, number) => (
        <fieldset className="space-y-3 rounded-md border border-border p-4" key={stage.id}>
          <legend className="px-1 font-semibold">
            {t("modules.pathFinder.stageNumber", { number: number + 1 })}
          </legend>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <TextField
              label={t("modules.pathFinder.stageName")}
              value={stage.name}
              isRequired
              onChange={(name) => updateStage(stage.id, { name })}
            />
            <TextField
              label={t("modules.pathFinder.description")}
              value={stage.description}
              onChange={(description) => updateStage(stage.id, { description })}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={stage.end}
                onChange={(event) => updateStage(stage.id, { end: event.target.checked })}
              />
              {t("modules.pathFinder.end")}
            </label>
            <Button variant="ghost" isDisabled={number === 0} onPress={() => moveStage(number, -1)}>
              {t("modules.pathFinder.moveUp")}
            </Button>
            <Button
              variant="ghost"
              isDisabled={number === stages.length - 1}
              onPress={() => moveStage(number, 1)}
            >
              {t("modules.pathFinder.moveDown")}
            </Button>
            <Button
              variant="ghost"
              onPress={() => setStages(stages.filter(({ id }) => id !== stage.id))}
            >
              {t("modules.pathFinder.removeStage")}
            </Button>
          </div>
          {stage.touchpoints.length > 1 && (
            <p className="text-sm text-text-muted">
              {t("modules.pathFinder.pattern", {
                pattern: `(${stage.touchpoints.map((_, index) => index + 1).join(` ${t("modules.pathFinder.or")} `)})`,
              })}
            </p>
          )}
          {stage.touchpoints.map((point, index) => (
            <PointEditor
              key={point.id}
              point={point}
              modules={modules}
              index={index}
              onChange={(changed) =>
                updateStage(stage.id, {
                  touchpoints: stage.touchpoints.map((item) =>
                    item.id === point.id ? changed : item,
                  ),
                })
              }
              {...(stage.touchpoints.length > 1
                ? {
                    onRemove: () =>
                      updateStage(stage.id, {
                        touchpoints: stage.touchpoints.filter(({ id }) => id !== point.id),
                      }),
                  }
                : {})}
            />
          ))}
          <Button
            variant="secondary"
            isDisabled={stage.touchpoints.length >= 5 || !defaultModule}
            onPress={() =>
              updateStage(stage.id, {
                touchpoints: [...stage.touchpoints, defaultPoint(modules, defaultModule)],
              })
            }
          >
            {t("modules.pathFinder.addPoint")}
          </Button>
        </fieldset>
      ))}
      <Button
        variant="secondary"
        isDisabled={stages.length >= 50 || !defaultModule}
        onPress={() =>
          setStages([
            ...stages,
            {
              id: crypto.randomUUID(),
              name: "",
              description: "",
              end: false,
              touchpoints: [defaultPoint(modules, defaultModule)],
            },
          ])
        }
      >
        {t("modules.pathFinder.addStage")}
      </Button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {active ? (
          <DialogTrigger>
            <Button isDisabled={busy}>{t("common.actions.save")}</Button>
            <Dialog title={t("common.actions.save")}>
              {({ close }) => (
                <div className="flex flex-col gap-2">
                  <Button
                    onPress={() => {
                      close();
                      void save("new_version");
                    }}
                  >
                    {t("modules.pathFinder.newVersion")}
                  </Button>
                  <Button
                    variant="secondary"
                    onPress={() => {
                      close();
                      void save("override");
                    }}
                  >
                    {t("modules.pathFinder.override")}
                  </Button>
                  <Button variant="ghost" onPress={close}>
                    {t("common.actions.cancel")}
                  </Button>
                </div>
              )}
            </Dialog>
          </DialogTrigger>
        ) : (
          <>
            <Button variant="secondary" isDisabled={busy} onPress={() => void save("draft")}>
              {t("common.actions.save")}
            </Button>
            <Button isPending={busy} isDisabled={busy} onPress={() => void save("start")}>
              {t("modules.pathFinder.start")}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
