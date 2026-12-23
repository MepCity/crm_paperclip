"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  CPQ_LIMITS,
  GUIDED_MODULES,
  type GuidedFlow,
  type GuidedModule,
  guidedFields,
} from "@crm/core/records/cpq";
import { useState } from "react";
import { GuidedDialog } from "@/components/records/line-items";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { previewGuidedFlow } from "./actions";
import {
  draftOfGuided,
  type GuidedDraft,
  inputOfGuided,
  inputsOf,
  isGuidedComplete,
  newInput,
  newQuestion,
  type QuestionDraft,
  questionsOf,
} from "./guided-draft";
import { Step } from "./parts";
import { RuleFrame } from "./rule-frame";

type Fields = Readonly<Record<GuidedModule, readonly FieldDefinition[]>>;

function QuestionEditor({
  value,
  fields,
  full,
  onChange,
}: {
  value: QuestionDraft;
  fields: Fields;
  /** The flow has as many inputs as it may have. */
  full: boolean;
  onChange: (value: QuestionDraft) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { title, text, inputs } = value;
  const setInput = (at: number, patch: Partial<QuestionDraft["inputs"][number]>) =>
    onChange({
      ...value,
      inputs: inputs.map((one, index) => (index === at ? { ...one, ...patch } : one)),
    });
  return (
    <div className="space-y-4">
      <p className="text-sm text-text-muted">{t("cpq.guided.allRequired")}</p>
      <Labeled label={t("cpq.guided.questionTitle")}>
        <input
          className={controlClass}
          maxLength={CPQ_LIMITS.title}
          value={title}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
        />
      </Labeled>
      <Labeled label={t("cpq.guided.question")}>
        <textarea
          rows={3}
          className={controlClass}
          placeholder={t("cpq.guided.questionHint")}
          maxLength={CPQ_LIMITS.question}
          value={text}
          onChange={(event) => onChange({ ...value, text: event.target.value })}
        />
      </Labeled>
      <fieldset className="space-y-3">
        <legend className="mb-1 text-md text-text">{t("cpq.guided.inputs")}</legend>
        <p className="text-sm text-text-muted">{t("cpq.guided.inputsHint")}</p>
        {inputs.map(({ key, module, field }, index) => (
          <div key={key} className="flex flex-wrap items-center gap-3">
            <select
              aria-label={t("cpq.guided.inputModule", { n: index + 1 })}
              className={controlClass}
              value={module}
              onChange={(event) =>
                setInput(index, { module: event.target.value as GuidedModule | "", field: "" })
              }
            >
              <option value="">{t("cpq.guided.chooseModule")}</option>
              {GUIDED_MODULES.map((id) => (
                <option key={id} value={id}>
                  {display.getModulePlural(id)}
                </option>
              ))}
            </select>
            <select
              aria-label={t("cpq.guided.inputField", { n: index + 1 })}
              className={controlClass}
              disabled={!module}
              value={field}
              onChange={(event) => setInput(index, { field: event.target.value })}
            >
              <option value="">{t("cpq.guided.chooseField")}</option>
              {(module ? guidedFields(module, fields[module]) : [])
                .filter(
                  ({ apiName }) =>
                    apiName === field ||
                    !inputs.some((one) => one.module === module && one.field === apiName),
                )
                .map((one) => (
                  <option key={one.apiName} value={one.apiName}>
                    {display.getFieldLabel(module, one)}
                  </option>
                ))}
            </select>
            <Button
              variant="ghost"
              size="sm"
              isDisabled={inputs.length === 1}
              aria-label={t("cpq.guided.removeInput", { n: index + 1 })}
              onPress={() => onChange({ ...value, inputs: inputs.filter((_, at) => at !== index) })}
            >
              <Icons.close aria-hidden className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button
          variant="ghost"
          isDisabled={full}
          onPress={() => onChange({ ...value, inputs: [...inputs, newInput()] })}
        >
          {`+ ${t("cpq.guided.addInput")}`}
        </Button>
      </fieldset>
    </div>
  );
}

/** Designs the questions that lead to a product. */
export function GuidedForm({
  orgSlug,
  rule,
  start,
  fields,
  readOnly,
}: {
  orgSlug: string;
  rule?: GuidedFlow;
  start?: GuidedDraft;
  fields: Fields;
  readOnly: boolean;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState<GuidedDraft>(() =>
    rule
      ? draftOfGuided(rule)
      : // The browser numbers the questions, so the first one is made here.
        { ...(start as GuidedDraft), questions: [newQuestion()] },
  );
  const [at, setAt] = useState(0);
  const [preview, setPreview] = useState(false);
  const { questions } = draft;
  const current = Math.min(at, questions.length - 1);
  const question = questions[current];
  const set = (patch: Partial<GuidedDraft>) => setDraft((now) => ({ ...now, ...patch }));
  const titleOf = (index: number) =>
    questions[index]?.title.trim() || t("cpq.guided.untitled", { n: index + 1 });
  const complete = isGuidedComplete(draft);
  return (
    <>
      <RuleFrame
        orgSlug={orgSlug}
        kind="guided"
        rule={rule}
        draft={draft}
        onChange={set}
        input={() => inputOfGuided(draft)}
        complete={complete}
        readOnly={readOnly}
        place={(path) => {
          const index = /^questions\.(\d+)/.exec(path)?.[1];
          return index === undefined ? undefined : titleOf(Number(index));
        }}
      >
        {(locked) => (
          <Step title={t("cpq.guided.questions")}>
            <div className="grid gap-6 md:grid-cols-[240px_1fr]">
              <div className="space-y-2">
                <ol className="space-y-1">
                  {questions.map(({ key }, index) => (
                    <li key={key} className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-current={index === current ? "step" : undefined}
                        className={`grow rounded-md px-3 py-2 text-left text-md text-text ${
                          index === current ? "bg-primary-subtle" : ""
                        }`}
                        onClick={() => setAt(index)}
                      >
                        {`${index + 1}. ${titleOf(index)}`}
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={locked || questions.length === 1}
                        aria-label={t("cpq.guided.removeQuestion", { n: index + 1 })}
                        onPress={() => {
                          set({ questions: questions.filter((_, place) => place !== index) });
                          if (index < current) setAt(current - 1);
                        }}
                      >
                        <Icons.close aria-hidden className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ol>
                <Button
                  variant="ghost"
                  isDisabled={
                    locked ||
                    questions.length >= CPQ_LIMITS.questions ||
                    inputsOf(draft) >= CPQ_LIMITS.inputs
                  }
                  onPress={() => {
                    set({ questions: [...questions, newQuestion()] });
                    setAt(questions.length);
                  }}
                >
                  {`+ ${t("cpq.guided.addQuestion")}`}
                </Button>
              </div>
              {question && (
                <QuestionEditor
                  key={question.key}
                  value={question}
                  fields={fields}
                  full={inputsOf(draft) >= CPQ_LIMITS.inputs}
                  onChange={(next) =>
                    set({
                      questions: questions.map((one, index) => (index === current ? next : one)),
                    })
                  }
                />
              )}
            </div>
            {!readOnly && (
              <Button variant="secondary" isDisabled={!complete} onPress={() => setPreview(true)}>
                {t("cpq.guided.preview")}
              </Button>
            )}
          </Step>
        )}
      </RuleFrame>
      {preview && (
        <GuidedDialog
          name={draft.name}
          questions={questionsOf(draft)}
          fields={fields}
          search={(answers) => previewGuidedFlow(orgSlug, questionsOf(draft), answers)}
          onClose={() => setPreview(false)}
        />
      )}
    </>
  );
}
