"use client";

import { AUTOMATION_MODULES, type AutomationModule } from "@crm/core/automation/model";
import { type CreateBlueprintInput, isProcessField } from "@crm/core/blueprints/model";
import type { FieldDefinition } from "@crm/core/records";
import { PIPELINE_FIELD } from "@crm/core/records/pipelines";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { ConditionEditor } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { type ConditionDraft, conditionCriteria } from "@/modules/automation-rules/draft";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { createBlueprint, loadModuleChoices } from "./actions";
import { Problem } from "./controls";
import type { BlueprintResult } from "./types";

const isPipelineField = ({ apiName, custom }: FieldDefinition) =>
  apiName === PIPELINE_FIELD && !custom;
const ALL: ConditionDraft = { all: true, rows: [], pattern: "" };

/** Name, module, layout, field and criteria of a new blueprint; the editor opens next. */
export function CreateDialog({
  orgSlug,
  choices: first,
  onClose,
}: {
  orgSlug: string;
  /** Of the module that is chosen at the start. */
  choices: EditorChoices;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const [choices, setChoices] = useState(first);
  const [module, setModule] = useState<AutomationModule>(first.module);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [field, setField] = useState("");
  const [pipeline, setPipeline] = useState("");
  const [criteria, setCriteria] = useState(ALL);
  const [continuous, setContinuous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BlueprintResult<unknown> | null>(null);
  const loaded = choices.module === module;
  const fields = loaded ? choices.fields.filter(isProcessField) : [];
  // The stages of deals belong to a pipeline once there are any.
  const pipelineField =
    loaded && module === "Deals" ? choices.fields.find(isPipelineField) : undefined;
  const byPipeline = field === "Stage" && pipelineField !== undefined;
  const home = String(pipelineField?.defaultValue ?? "");

  const failed = (): BlueprintResult<never> => ({ ok: false, message: t("common.error") });
  async function chooseModule(next: AutomationModule) {
    setModule(next);
    setField("");
    setCriteria(ALL);
    setResult(null);
    const answer = await loadModuleChoices(orgSlug, next).catch(failed);
    if (answer.ok) setChoices(answer.value);
    else setResult(answer);
  }
  async function create() {
    setBusy(true);
    setResult(null);
    const answer = await createBlueprint(orgSlug, {
      name,
      description,
      module,
      field,
      ...(byPipeline ? { pipeline: pipeline || home } : {}),
      criteria: conditionCriteria(criteria),
      continuous,
    } as CreateBlueprintInput).catch(failed);
    if (answer.ok) return router.push(`/crm/${orgSlug}/settings/blueprint/${answer.value}`);
    setBusy(false);
    setResult(answer);
  }
  const places: Record<string, string> = {
    name: t("blueprints.name"),
    field: t("blueprints.chooseField"),
    criteria: t("blueprints.criteria"),
    module: t("blueprints.module"),
  };
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="create-blueprint-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(860px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <h2 id="create-blueprint-title" className="text-xl font-semibold text-text">
          {t("blueprints.create")}
        </h2>
        <Problem result={result} where={(path) => places[path] ?? ""} />
        <Labeled label={t("blueprints.name")}>
          <input
            required
            className={controlClass}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <div className="grid gap-4 sm:grid-cols-3">
          <Choice
            label={t("blueprints.module")}
            value={module}
            options={modules.map((id) => ({ id, label: display.getModulePlural(id) }))}
            onChange={(next) => void chooseModule(next)}
          />
          <Choice
            label={t("blueprints.layout")}
            value="standard"
            options={[{ id: "standard", label: t("blueprints.standardLayout") }]}
            onChange={() => {}}
          />
          <Choice
            label={t("blueprints.chooseField")}
            value={field}
            options={[
              { id: "", label: t("blueprints.noField") },
              ...fields.map((item) => ({
                id: item.apiName,
                label: display.getFieldLabel(module, item),
              })),
            ]}
            onChange={setField}
          />
          {byPipeline ? (
            <Choice
              label={t("settings.pipelines.choose")}
              value={pipeline || home}
              options={(pipelineField.picklist ?? []).map(({ storedValue, displayValue }) => ({
                id: storedValue,
                label: displayValue,
              }))}
              onChange={setPipeline}
            />
          ) : null}
        </div>
        <p className="text-sm text-text-muted">{t("blueprints.fieldHint")}</p>
        {loaded ? (
          <fieldset>
            <legend className="mb-2 font-semibold text-md text-text">
              {t("blueprints.criteria")}
            </legend>
            <ConditionEditor
              choices={choices}
              draft={criteria}
              count={1}
              first
              onChange={setCriteria}
            />
          </fieldset>
        ) : (
          <p role="status" className="text-sm text-text-muted">
            {t("common.loading")}
          </p>
        )}
        <Labeled label={t("blueprints.description")}>
          <textarea
            className={controlClass}
            rows={2}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <details>
          <summary className="cursor-pointer text-md text-text">{t("blueprints.advanced")}</summary>
          <label className="mt-3 flex items-start gap-2 text-md text-text">
            <input
              type="checkbox"
              className="mt-1"
              checked={continuous}
              onChange={(event) => setContinuous(event.target.checked)}
            />
            <span>
              {t("blueprints.isContinuous")}
              <span className="block text-sm text-text-muted">
                {t("blueprints.continuousHint")}
              </span>
            </span>
          </label>
        </details>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("automation.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy || !loaded || !name.trim() || !field}>
            {t("automation.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
