"use client";

import type { TransferResult } from "@crm/core/records/pipeline-service";
import { X } from "lucide-react";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MultiSelect } from "@/components/ui/multi-select";
import { TextField } from "@/components/ui/text-field";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { MoveButtons, moved, PipelineModal, StageMark, useChange, usePipelineText } from "./parts";
import type { PipelineActions, PipelineRow, PipelineSettings } from "./port";

/** Name, stages in their order and the default mark of a new or stored pipeline. */
export function PipelineDialog({
  settings,
  pipeline,
  save,
  onCreateStage,
  onClose,
}: {
  settings: PipelineSettings;
  pipeline?: PipelineRow;
  save: PipelineActions["savePipeline"];
  onCreateStage: () => void;
  onClose: () => void;
}) {
  const text = usePipelineText();
  const { busy, error, run, clear } = useChange();
  const [name, setName] = useState(pipeline?.name ?? "");
  const [stages, setStages] = useState<readonly string[]>(pipeline?.stages ?? []);
  const [isDefault, setDefault] = useState(pipeline?.isDefault ?? false);
  const stageOf = (value: string) => settings.stages.find((stage) => stage.value === value);
  const change = (next: readonly string[]) => {
    clear();
    setStages(next);
  };
  const same =
    pipeline &&
    name.trim() === pipeline.name &&
    isDefault === pipeline.isDefault &&
    stages.join("\n") === pipeline.stages.join("\n");
  return (
    <PipelineModal
      title={text(pipeline ? "editTitle" : "createTitle")}
      busy={busy}
      error={error}
      saveLabel={text("save")}
      canSave={Boolean(name.trim() && stages.length && !same)}
      onClose={onClose}
      onSave={() =>
        void run(() =>
          save(settings.revision, {
            ...(pipeline ? { id: pipeline.id } : {}),
            name: name.trim(),
            isDefault,
            stages: [...stages],
          }),
        ).then((saved) => saved && onClose())
      }
    >
      <TextField
        label={text("name")}
        isRequired
        maxLength={100}
        value={name}
        onChange={(next) => {
          clear();
          setName(next);
        }}
      />
      <label className="flex flex-col gap-1 text-sm">
        {text("layout")}
        <select className={controlClass} defaultValue="standard">
          <option value="standard">{text("standard")}</option>
        </select>
      </label>
      <div className="space-y-2">
        <MultiSelect
          label={text("stages")}
          showLabel
          placeholder={text("addStages")}
          options={settings.stages.map(({ value, label }) => ({ id: value, label }))}
          value={stages}
          onChange={(next) =>
            change([
              ...stages.filter((stage) => next.includes(stage)),
              ...next.filter((stage) => !stages.includes(stage)),
            ])
          }
        />
        <ol aria-label={text("stages")} className="rounded-md border border-border empty:hidden">
          {stages.map((value, index) => {
            const stage = stageOf(value);
            const label = stage?.label ?? value;
            return (
              <li
                key={value}
                className="flex items-center justify-between border-b border-border px-3 py-1 text-sm last:border-0"
              >
                <span className="flex items-center gap-2">
                  {label} <StageMark category={stage?.category} />
                </span>
                <span className="inline-flex">
                  <MoveButtons
                    name={label}
                    index={index}
                    count={stages.length}
                    disabled={busy}
                    onMove={(to) => change(moved(stages, index, to))}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={text("removeNamed", { name: label })}
                    isDisabled={busy}
                    onPress={() => change(stages.filter((item) => item !== value))}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                </span>
              </li>
            );
          })}
        </ol>
        <Button variant="ghost" size="sm" isDisabled={busy} onPress={onCreateStage}>
          {text("createStage")}
        </Button>
      </div>
      <Checkbox
        label={text("setDefault")}
        isSelected={isDefault}
        isDisabled={Boolean(pipeline?.isDefault)}
        onChange={setDefault}
      />
      {settings.pipelines.length === 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-text-muted">
          <li>{text("noteCreated")}</li>
          <li>{text("noteMoved")}</li>
        </ul>
      ) : pipeline ? (
        <p className="text-sm text-text-muted">{text("noteRemoved")}</p>
      ) : null}
    </PipelineModal>
  );
}

/** Deletes a pipeline after its open deals have a stage in another one. */
export function DeletePipelineDialog({
  settings,
  pipeline,
  remove,
  onDone,
  onClose,
}: {
  settings: PipelineSettings;
  pipeline: PipelineRow;
  remove: PipelineActions["remove"];
  onDone: (result: TransferResult) => void;
  onClose: () => void;
}) {
  const text = usePipelineText();
  const t = useUiTranslations();
  const { busy, error, run, clear } = useChange();
  const others = settings.pipelines.filter(({ id }) => id !== pipeline.id);
  const [to, setTo] = useState(others[0]?.id ?? "");
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const target = others.find(({ id }) => id === to);
  const label = (value: string) =>
    settings.stages.find((stage) => stage.value === value)?.label ?? value;
  const used = settings.stages.filter(({ value }) => pipeline.open[value]);
  const total = used.reduce((sum, { value }) => sum + (pipeline.open[value] ?? 0), 0);
  // The same stage is the first guess; the administrator can choose another.
  const stageFor = (value: string) =>
    chosen[value] ?? (target?.stages.includes(value) ? value : "");
  const stages = Object.fromEntries(used.map(({ value }) => [value, stageFor(value)]));
  return (
    <PipelineModal
      title={text("deleteTitle", { name: accessName(pipeline.name, t) })}
      busy={busy}
      error={error}
      danger
      saveLabel={text("delete")}
      canSave={Boolean(target) && Object.values(stages).every(Boolean)}
      onClose={onClose}
      onSave={() => {
        let result: TransferResult = { moved: 0, locked: 0 };
        void run(async () => {
          const answer = await remove(
            settings.revision,
            pipeline.id,
            total ? { to, stages } : undefined,
          );
          if (answer.result) result = answer.result;
          return answer.state;
        }).then((done) => done && onDone(result));
      }}
    >
      <p className="text-sm text-text">
        {total ? text("deleteOpen", { count: total }) : text("deleteEmpty")}
      </p>
      {total ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            {text("moveTo")}
            <select
              className={controlClass}
              value={to}
              onChange={(event) => {
                clear();
                setTo(event.target.value);
                setChosen({});
              }}
            >
              {others.map(({ id, name }) => (
                <option key={id} value={id}>
                  {accessName(name, t)}
                </option>
              ))}
            </select>
          </label>
          <ul className="space-y-2">
            {used.map(({ value }) => (
              <li key={value} className="flex items-center justify-between gap-4 text-sm">
                <span>
                  {label(value)} ({pipeline.open[value]})
                </span>
                <select
                  className={controlClass}
                  aria-label={text("newStageOf", { stage: label(value) })}
                  value={stageFor(value)}
                  onChange={(event) => {
                    clear();
                    setChosen({ ...chosen, [value]: event.target.value });
                  }}
                >
                  <option value="">{text("chooseStage")}</option>
                  {target?.stages.map((stage) => (
                    <option key={stage} value={stage}>
                      {label(stage)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="text-sm text-text-muted">{text("deleteKept")}</p>
    </PipelineModal>
  );
}
