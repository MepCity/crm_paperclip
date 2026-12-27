"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { MoveButtons, moved, StageMark, useChange, usePipelineText } from "./parts";
import { DeletePipelineDialog, PipelineDialog } from "./pipeline-dialogs";
import type { PipelineActions, PipelineRow, PipelineSettings } from "./port";
import { StagesDialog } from "./stages-dialog";

const ILLUSTRATIONS = {
  ease: "M8 14h48v36H8z M8 24h48 M24 24v26 M40 24v26 M13 31h6 M29 31h6 M45 31h6 M13 39h6 M29 39h6",
  track: "M9 48V16 M9 48h46 M15 41l12-12 9 5 16-16 M45 18h7v7",
  close: "M53 32a21 21 0 1 1-42 0 21 21 0 0 1 42 0z M23 32l6 6 12-12",
};
const EMPTY_CARDS = ["ease", "track", "close"] as const;

type Open =
  | { dialog: "stages" }
  | { dialog: "pipeline"; pipeline?: PipelineRow }
  | { dialog: "delete"; pipeline: PipelineRow };

/** The pipelines of deals and the stages they are made of. */
export function PipelinesScreen({
  settings,
  categories,
  actions,
  mapping = false,
}: {
  settings: PipelineSettings;
  categories: Readonly<Record<string, string | undefined>>;
  actions: PipelineActions;
  /** Opens the stages at once, for the link on the layouts of Deals. */
  mapping?: boolean;
}) {
  const text = usePipelineText();
  const t = useUiTranslations();
  const router = useRouter();
  const { busy, error, run } = useChange();
  const [open, setOpen] = useState<Open | null>(mapping ? { dialog: "stages" } : null);
  /** Stages opened from a pipeline that is being written, whose window stays below. */
  const [stagesOnTop, setStagesOnTop] = useState(false);
  const display = useMetadataDisplayAdapter();
  /** The stages by the names people read; the window that renames them keeps the stored ones. */
  const named: PipelineSettings = {
    ...settings,
    stages: settings.stages.map((stage) => ({
      ...stage,
      label: display.getPicklistOptionLabel("Deals", "Stage", {
        storedValue: stage.value,
        displayValue: stage.label,
      }),
    })),
  };
  const { pipelines } = settings;
  const stageOf = (value: string) => named.stages.find((stage) => stage.value === value);
  const refreshed =
    <Args extends unknown[], Result>(action: (...args: Args) => Promise<Result>) =>
    async (...args: Args) => {
      const result = await action(...args);
      router.refresh();
      return result;
    };

  return (
    <div className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      {pipelines.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold text-text">{text("title")}</h1>
          <Button onPress={() => setOpen({ dialog: "pipeline" })}>{text("create")}</Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {pipelines.length === 0 ? (
        <div className="space-y-6 text-center">
          <h1 className="text-xl font-semibold text-text">{text("title")}</h1>
          <ul className="grid gap-6 md:grid-cols-3">
            {EMPTY_CARDS.map((card) => (
              <li key={card} className="flex flex-col items-center gap-2">
                <svg
                  aria-hidden
                  className="size-(--size-settings-pipeline-illustration) text-primary"
                  viewBox="0 0 64 64"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={ILLUSTRATIONS[card]} />
                </svg>
                <h2 className="font-bold text-text">{text(`cards.${card}Title`)}</h2>
                <p className="text-(length:--text-settings-body) text-text-muted">
                  {text(`cards.${card}`)}
                </p>
              </li>
            ))}
          </ul>
          <Button onPress={() => setOpen({ dialog: "pipeline" })}>{text("create")}</Button>
        </div>
      ) : (
        <div className="overflow-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border">
              <tr>
                {["name", "layout", "stages", "deals"].map((column) => (
                  <th key={column} scope="col" className="px-4 py-3 font-semibold text-text">
                    {text(column)}
                  </th>
                ))}
                <th scope="col">
                  <span className="sr-only">{text("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {pipelines.map((pipeline, index) => (
                <tr key={pipeline.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-4 py-3 font-normal text-text">
                    {accessName(pipeline.name, t)}
                    {pipeline.isDefault ? (
                      <span className="ml-2 rounded bg-bg px-2 py-0.5 text-xs text-text-muted">
                        {text("default")}
                      </span>
                    ) : null}
                  </th>
                  <td className="px-4 py-3 text-text">{text("standard")}</td>
                  <td className="px-4 py-3 text-text">
                    {pipeline.stages.map((value, position) => (
                      <span key={value}>
                        {position ? " → " : ""}
                        {stageOf(value)?.label ?? value}{" "}
                        <StageMark category={stageOf(value)?.category} />
                      </span>
                    ))}
                  </td>
                  <td className="px-4 py-3 text-text">{pipeline.deals}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    <MoveButtons
                      name={accessName(pipeline.name, t)}
                      index={index}
                      count={pipelines.length}
                      disabled={busy}
                      onMove={(to) =>
                        void run(() =>
                          refreshed(actions.reorder)(
                            settings.revision,
                            moved(pipelines, index, to).map(({ id }) => id),
                          ),
                        )
                      }
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={text("editNamed", { name: accessName(pipeline.name, t) })}
                      onPress={() => setOpen({ dialog: "pipeline", pipeline })}
                    >
                      {text("edit")}
                    </Button>
                    <span title={pipeline.isDefault ? text("deleteDefault") : undefined}>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={text("deleteNamed", { name: accessName(pipeline.name, t) })}
                        isDisabled={pipeline.isDefault}
                        onPress={() => setOpen({ dialog: "delete", pipeline })}
                      >
                        {text("delete")}
                      </Button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open?.dialog === "pipeline" ? (
        <PipelineDialog
          settings={named}
          {...(open.pipeline ? { pipeline: open.pipeline } : {})}
          save={refreshed(actions.savePipeline)}
          onCreateStage={() => setStagesOnTop(true)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.dialog === "delete" ? (
        <DeletePipelineDialog
          settings={named}
          pipeline={open.pipeline}
          remove={refreshed(actions.remove)}
          onClose={() => setOpen(null)}
          onDone={({ moved: count, locked }) => {
            setOpen(null);
            toast({
              variant: locked ? "info" : "success",
              title: text("moved", { count }),
              ...(locked ? { message: text("locked", { count: locked }) } : {}),
            });
          }}
        />
      ) : null}
      {stagesOnTop || open?.dialog === "stages" ? (
        <StagesDialog
          settings={settings}
          categories={categories}
          save={refreshed(actions.saveStages)}
          onClose={() => (stagesOnTop ? setStagesOnTop(false) : setOpen(null))}
        />
      ) : null}
    </div>
  );
}
