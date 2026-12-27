"use client";

import "./report-builder.css";

import type { ReportDefinition, ReportInput, ReportLevel } from "@crm/core/definitions";
import { isReportGroupable } from "@crm/core/definitions/report-fields";
import { useLayoutEffect, useRef, useState } from "react";
import { leaveOpenForms, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { snapshotReport } from "./joined-definition";
import { JoinedReportDialog } from "./joined-report-dialog";
import { type JoinedPanel, JoinedReportSettings } from "./joined-report-settings";
import type { ReportBuilderActions } from "./report-actions";
import { ReportConditionsDialog, ReportSaveDialog, type ReportTexts } from "./report-dialogs";
import { FAILED, levelOn, useReportDraft } from "./report-draft";
import { ReportModulesStep } from "./report-modules-step";
import { builderError, ReportRun } from "./report-run";
import { type OpenPanel, ReportSettings } from "./report-settings";

/** `modules`: what the report is over. `edit`: its settings beside a preview. `run`: all of it. */
type Step = "modules" | "edit" | "run";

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
  initial?: ReportInput & Pick<ReportDefinition, "id" | "revision">;
  /** Folder names already in use. */
  folders?: readonly string[];
  onCancel(): void;
  onSaved(report: ReportDefinition): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const state = useReportDraft(module, actions, initial);
  const [step, setStep] = useState<Step>(initial ? "edit" : "modules");
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef<Step | null>(initial ? "edit" : null);
  useLayoutEffect(() => {
    if (previousStep.current !== step) heading.current?.focus({ preventScroll: true });
    previousStep.current = step;
  }, [step]);
  const [panel, setPanel] = useState<OpenPanel | null>(null);
  const [dialog, setDialog] = useState<"save" | "filter" | "joined" | null>(null);
  const [parts, setParts] = useState(initial?.joined);
  const [group, setGroup] = useState<ReportLevel | undefined>(
    initial?.joined ? initial.grouping[0] : undefined,
  );
  const [joinedPanel, setJoinedPanel] = useState<JoinedPanel | null>(null);
  const [joinedChanged, setJoinedChanged] = useState(false);
  const creating = Boolean(parts && !initial?.joined);
  const permissions = usePermissions();
  const canJoin =
    permissions?.features.reports.manage !== false && actions.joinedSources && actions.joinedSource;
  const groupable = state.sources[0]?.fields.filter(
    (field) => isReportGroupable(field) && field.masked?.open !== false,
  );
  const defaultGroup =
    groupable?.find(({ apiName }) => apiName === state.recordNameField) ?? groupable?.[0];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Repeating the same save after a lost answer must not create a second report. */
  const lastSave = useRef<{ content: string; key: string } | null>(null);
  const { draft } = state;
  const unsaved = useUnsavedChanges(
    state.changed || joinedChanged || (!initial && step !== "modules"),
    "discard",
  );
  const title = parts
    ? initial?.joined
      ? draft.name
      : t("reports.joined.untitled")
    : draft.name || t("reports.builder.untitled");
  const input: ReportInput =
    parts && group
      ? {
          module,
          name: title,
          description: creating ? "" : draft.description,
          folder: draft.folder,
          grouping: [group],
          joined: parts,
          columns: [],
          criteria: null,
          aggregates: [],
          sort: null,
        }
      : state.input;
  const complete = parts ? state.status === "ready" && Boolean(group) : state.complete;
  const primary = display.getModulePlural(module);

  async function save(texts: ReportTexts) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const next = {
      ...input,
      ...texts,
      name: texts.name.trim(),
      folder: texts.folder.trim(),
    };
    const content = JSON.stringify(next);
    if (lastSave.current?.content !== content)
      lastSave.current = { content, key: crypto.randomUUID() };
    try {
      const result = await actions.save(
        next,
        initial && !creating
          ? { id: initial.id, expectedRevision: initial.revision }
          : { idempotencyKey: lastSave.current.key },
      );
      if (!result.ok) return setError(result.error.code);
      await unsaved.settle();
      onSaved(result.value);
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }
  const cancel = () => leaveOpenForms(() => void unsaved.settle().then(onCancel));
  const isOpen = panel !== null || joinedPanel !== null;
  return (
    <section
      className="flex min-h-full flex-col bg-bg text-md"
      aria-label={t("modules.definitionWrites.builder")}
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-surface px-5 py-3">
        <div className="min-w-0">
          <h1
            ref={heading}
            tabIndex={-1}
            className="truncate text-(length:--size-task-title) font-semibold"
          >
            {title}
          </h1>
          {step !== "modules" && (
            <div className="flex flex-wrap items-center gap-x-3 text-text-muted">
              <p>
                {!parts && draft.related.length
                  ? t("reports.builder.subtitle", { name: primary, count: draft.related.length })
                  : primary}
              </p>
              {step === "edit" && !parts && (
                <Button
                  variant="ghost"
                  size="compact"
                  isDisabled={isOpen || state.status !== "ready"}
                  onPress={() => setStep("modules")}
                >
                  {t("reports.builder.chooseRelated")}
                </Button>
              )}
              {step === "edit" && canJoin && (
                <div className="flex flex-wrap items-center gap-x-2">
                  {!parts && <span>{t("reports.joined.prompt")}</span>}
                  <Button
                    variant="ghost"
                    size="compact"
                    className="text-primary underline underline-offset-2"
                    isDisabled={
                      isOpen || state.status !== "ready" || (!parts && (!defaultGroup || !complete))
                    }
                    onPress={() => setDialog("joined")}
                  >
                    {t(parts ? "reports.joined.edit" : "reports.joined.title")}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          {step === "run" && !parts && (
            <Button variant="secondary" className="gap-2" onPress={() => setDialog("filter")}>
              <Icons.filter className="size-4" aria-hidden />
              {t("reports.filter.title")}
            </Button>
          )}
          <Button variant="secondary" isDisabled={busy || isOpen} onPress={cancel}>
            {t("common.actions.cancel")}
          </Button>
          {step === "modules" && (
            <Button
              isDisabled={state.status !== "ready" || state.adding}
              onPress={() => setStep("edit")}
            >
              {t("modules.observedFlows.continue")}
            </Button>
          )}
          {step === "edit" && (
            <Button
              variant="secondary"
              isDisabled={isOpen || !complete}
              onPress={() => setStep("run")}
            >
              {t("modules.definitionWrites.run")}
            </Button>
          )}
          {step === "run" && (
            <Button variant="secondary" onPress={() => setStep("edit")}>
              {t("reports.edit")}
            </Button>
          )}
          {step !== "modules" && (
            <Button
              isDisabled={busy || isOpen || !complete}
              onPress={() => {
                setError(null);
                setDialog("save");
              }}
            >
              {t("common.actions.save")}
            </Button>
          )}
        </div>
      </header>
      {state.status === "loading" && (
        <p role="status" className="p-5">
          {t("modules.reports.loading")}
        </p>
      )}
      {state.error && (
        <div className="space-y-3 p-5">
          <p role="alert">{t(builderError(state.error))}</p>
          {state.status === "error" && (
            <Button variant="secondary" onPress={state.retry}>
              {t("modules.assignment.retry")}
            </Button>
          )}
        </div>
      )}
      {state.status === "ready" && step === "modules" && (
        <div className="p-4 md:p-5">
          <ReportModulesStep state={state} />
        </div>
      )}
      {state.status === "ready" && step === "edit" && (
        <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start items-start gap-4 p-4 md:p-5 lg:grid-cols-[var(--size-report-settings-width)_minmax(0,1fr)]">
          <aside className="min-w-0 rounded-lg border border-border bg-surface">
            {parts && group ? (
              <JoinedReportSettings
                state={state}
                parts={parts}
                group={group}
                actions={actions}
                panel={joinedPanel}
                onPanel={setJoinedPanel}
                onGroup={(next) => {
                  setGroup(next);
                  setJoinedChanged(true);
                }}
                onPart={(index, next) => {
                  setParts(parts.map((part, slot) => (slot === index ? next : part)));
                  setJoinedChanged(true);
                }}
              />
            ) : (
              <ReportSettings state={state} panel={panel} onPanel={setPanel} />
            )}
          </aside>
          <div className="report-builder-preview min-w-0 rounded-lg border border-border bg-surface p-4">
            <ReportRun
              key="preview"
              state={{ ...state, input, complete }}
              actions={actions}
              preview
            />
          </div>
        </div>
      )}
      {state.status === "ready" && step === "run" && (
        <div className="p-5">
          <ReportRun
            key="run"
            state={{ ...state, input, complete }}
            actions={actions}
            preview={false}
          />
        </div>
      )}
      {dialog === "filter" && (
        <ReportConditionsDialog state={state} onClose={() => setDialog(null)} />
      )}
      {dialog === "joined" && actions.joinedSources && actions.joinedSource && (
        <JoinedReportDialog
          first={parts?.[0] ?? snapshotReport({ ...state.input, name: title }, initial?.id)}
          parts={parts}
          actions={{ joinedSources: actions.joinedSources, joinedSource: actions.joinedSource }}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            if (!group && defaultGroup) setGroup(levelOn(defaultGroup, "row"));
            setParts(next);
            setJoinedChanged(true);
            setDialog(null);
          }}
        />
      )}
      {dialog === "save" && (
        <ReportSaveDialog
          texts={{ name: title, description: input.description, folder: draft.folder }}
          folders={folders}
          folderNeeded={!initial || creating}
          busy={busy}
          error={error}
          onSave={(texts) => void save(texts)}
          onClose={() => !busy && setDialog(null)}
        />
      )}
      {unsaved.dialog}
    </section>
  );
}
