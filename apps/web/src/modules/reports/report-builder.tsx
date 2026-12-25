"use client";

import type { ReportDefinition, ReportInput } from "@crm/core/definitions";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import type { ReportBuilderActions } from "./report-actions";
import { ReportConditionsDialog, ReportSaveDialog, type ReportTexts } from "./report-dialogs";
import { FAILED, useReportDraft } from "./report-draft";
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
  const [panel, setPanel] = useState<OpenPanel | null>(null);
  const [dialog, setDialog] = useState<"save" | "leave" | "filter" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Repeating the same save after a lost answer must not create a second report. */
  const lastSave = useRef<{ content: string; key: string } | null>(null);
  const { draft } = state;
  const title = draft.name || t("reports.builder.untitled");
  const primary = display.getModulePlural(module);

  async function save(texts: ReportTexts) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const input = {
      ...state.input,
      ...texts,
      name: texts.name.trim(),
      folder: texts.folder.trim(),
    };
    const content = JSON.stringify(input);
    if (lastSave.current?.content !== content)
      lastSave.current = { content, key: crypto.randomUUID() };
    try {
      const result = await actions.save(
        input,
        initial
          ? { id: initial.id, expectedRevision: initial.revision }
          : { idempotencyKey: lastSave.current.key },
      );
      if (result.ok) onSaved(result.value);
      else setError(result.error.code);
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }
  const cancel = () =>
    state.changed || (!initial && step !== "modules") ? setDialog("leave") : onCancel();
  const isOpen = panel !== null;
  return (
    <section
      className="flex min-h-full flex-col bg-bg text-md"
      aria-label={t("modules.definitionWrites.builder")}
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-surface px-5 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{title}</h1>
          {step !== "modules" && (
            <div className="flex flex-wrap items-center gap-x-3 text-text-muted">
              <p>
                {draft.related.length
                  ? t("reports.builder.subtitle", { name: primary, count: draft.related.length })
                  : primary}
              </p>
              {step === "edit" && (
                <Button
                  variant="ghost"
                  size="compact"
                  isDisabled={isOpen || state.status !== "ready"}
                  onPress={() => setStep("modules")}
                >
                  {t("reports.builder.chooseRelated")}
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          {step === "run" && (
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
              isDisabled={isOpen || !state.complete}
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
              isDisabled={busy || isOpen || !state.complete}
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
      {state.status === "ready" && step === "modules" && <ReportModulesStep state={state} />}
      {state.status === "ready" && step === "edit" && (
        <div className="grid flex-1 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <aside className="border-r border-border bg-surface">
            <ReportSettings state={state} panel={panel} onPanel={setPanel} />
          </aside>
          <div className="min-w-0 p-5">
            <ReportRun key="preview" state={state} actions={actions} preview />
          </div>
        </div>
      )}
      {state.status === "ready" && step === "run" && (
        <div className="p-5">
          <ReportRun key="run" state={state} actions={actions} preview={false} />
        </div>
      )}
      {dialog === "filter" && (
        <ReportConditionsDialog state={state} onClose={() => setDialog(null)} />
      )}
      {dialog === "save" && (
        <ReportSaveDialog
          texts={{ name: title, description: draft.description, folder: draft.folder }}
          folders={folders}
          folderNeeded={!initial}
          busy={busy}
          error={error}
          onSave={(texts) => void save(texts)}
          onClose={() => !busy && setDialog(null)}
        />
      )}
      <ConfirmDialog
        isOpen={dialog === "leave"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("reports.builder.leaveTitle")}
        message={t("reports.builder.leaveText")}
        confirmLabel={t("reports.yes")}
        cancelLabel={t("reports.no")}
        onConfirm={onCancel}
      />
    </section>
  );
}
