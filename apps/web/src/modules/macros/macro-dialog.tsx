"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime, formatNumber } from "@crm/core/format";
import type { ModuleApiName } from "@crm/core/records";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { useFormat } from "@/lib/format-context";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import { MacroForm } from "./macro-form";
import { MacroRunView } from "./macro-run";
import { MacroSteps } from "./macro-steps";
import {
  createMacroPort,
  type MacroDetail,
  type MacroPort,
  type ShownMacro,
  type ShownRun,
} from "./port";

type View =
  | { kind: "list" }
  | { kind: "form"; macro?: MacroDetail }
  | { kind: "review"; macro: MacroDetail }
  | { kind: "run"; id: string };

/** Everything about macros in one window: choose, make, review, run and read what came of it. */
export function MacroDialog({
  orgSlug,
  module,
  recordIds,
  port: givenPort,
  onDone,
  onClose,
}: {
  orgSlug: string;
  module: ModuleApiName;
  recordIds: readonly string[];
  port?: MacroPort;
  /** A run changed records: whoever shows them reads them again. */
  onDone?: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const port = useMemo(
    () => givenPort ?? createMacroPort(orgSlug, module),
    [givenPort, orgSlug, module],
  );
  // The ticks may change under the open window; it keeps what it was opened with.
  const [ids] = useState(recordIds);
  const [view, setView] = useState<View>({ kind: "list" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const failed = t("macros.failed");
  const messageOf = useCallback(
    (failure: unknown) => (isAppError(failure) ? failure.message : failed),
    [failed],
  );
  const show = (next: View) => {
    setError("");
    setView(next);
  };
  async function attempt(work: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setPending(false);
    }
  }
  const open = (id: string, kind: "review" | "form") =>
    void attempt(async () => show({ kind, macro: await port.get(id) }));
  const finished = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: apiKeys.module(orgSlug, module) });
    void queryClient.invalidateQueries({ queryKey: apiKeys.module(orgSlug, "Tasks") });
    void queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) });
    onDone?.();
  }, [queryClient, orgSlug, module, onDone]);

  const title =
    view.kind === "form"
      ? t(view.macro ? "macros.form.editTitle" : "macros.form.createTitle")
      : view.kind === "review"
        ? view.macro.name
        : t(view.kind === "run" ? "macros.run.title" : "macros.title");
  return (
    <DialogFrame title={title} wide={view.kind !== "review"} onClose={() => !pending && onClose()}>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {view.kind === "list" ? (
        <MacroList
          port={port}
          messageOf={messageOf}
          isPending={pending}
          onReview={(id) => open(id, "review")}
          onEdit={(id) => open(id, "form")}
          onCreate={() => show({ kind: "form" })}
          onRun={(id) => show({ kind: "run", id })}
          onClose={onClose}
        />
      ) : null}
      {view.kind === "form" ? (
        <MacroForm
          port={port}
          module={module}
          macro={view.macro}
          messageOf={messageOf}
          onCancel={() => show({ kind: "list" })}
          onSaved={(id) => open(id, "review")}
        />
      ) : null}
      {view.kind === "review" ? (
        <>
          <div className="space-y-4 overflow-y-auto">
            {view.macro.description ? (
              <p className="whitespace-pre-wrap text-text-muted">{view.macro.description}</p>
            ) : null}
            <p>{t("macros.review.records", { count: ids.length })}</p>
            <MacroSteps module={module} steps={view.macro.steps} />
            {view.macro.isMine ? null : (
              <p className="text-sm text-text-muted">{t("macros.review.yourRights")}</p>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" isDisabled={pending} onPress={() => show({ kind: "list" })}>
              {t("macros.back")}
            </Button>
            <Button
              isPending={pending}
              isDisabled={view.macro.steps.every(({ problem }) => problem !== null)}
              onPress={() =>
                void attempt(async () => {
                  const { id } = await port.start(view.macro.id, ids);
                  show({ kind: "run", id });
                })
              }
            >
              {t("macros.review.run")}
            </Button>
          </div>
        </>
      ) : null}
      {view.kind === "run" ? (
        <MacroRunView
          key={view.id}
          port={port}
          orgSlug={orgSlug}
          module={module}
          id={view.id}
          messageOf={messageOf}
          onFinished={finished}
          onBack={() => show({ kind: "list" })}
          onClose={onClose}
        />
      ) : null}
    </DialogFrame>
  );
}

function MacroList({
  port,
  messageOf,
  isPending,
  onReview,
  onEdit,
  onCreate,
  onRun,
  onClose,
}: {
  port: MacroPort;
  messageOf: (failure: unknown) => string;
  isPending: boolean;
  onReview: (id: string) => void;
  onEdit: (id: string) => void;
  onCreate: () => void;
  onRun: (id: string) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [loaded, setLoaded] = useState<{ data: ShownMacro[]; canCreate: boolean } | null>(null);
  const [runs, setRuns] = useState<readonly ShownRun[]>([]);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<ShownMacro | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([port.list(), port.runs()]).then(
      ([list, latest]) => {
        if (!live) return;
        setLoaded(list);
        setRuns(latest);
      },
      (failure) => live && setError(messageOf(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, messageOf]);
  async function remove(macro: ShownMacro) {
    setBusy(true);
    try {
      await port.remove(macro.id);
      setLoaded(await port.list());
      setError("");
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }
  return (
    <>
      <div className="space-y-5 overflow-y-auto">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {!loaded && !error ? <Spinner /> : null}
        {loaded && !loaded.data.length ? (
          <p className="text-text-muted">
            {t(loaded.canCreate ? "macros.list.empty" : "macros.list.emptyReader")}
          </p>
        ) : null}
        {loaded?.data.length ? (
          <ul aria-label={t("macros.list.label")} className="divide-y divide-border">
            {loaded.data.map((macro) => (
              <li key={macro.id} className="flex items-center gap-3 py-2">
                <button
                  type="button"
                  disabled={isPending}
                  className="min-w-0 flex-1 rounded-md px-2 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => onReview(macro.id)}
                >
                  <span className="block truncate font-semibold text-text-strong">
                    {macro.name}
                  </span>
                  <span className="block truncate text-sm text-text-muted">
                    {[
                      macro.isMine
                        ? t(macro.isShared ? "macros.list.mineShared" : "macros.list.mine")
                        : macro.creatorLeft
                          ? t("macros.list.creatorLeft")
                          : t("macros.list.by", { name: macro.createdBy }),
                      macro.description,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
                {macro.isMine && loaded.canCreate ? (
                  <Button
                    variant="ghost"
                    isDisabled={isPending}
                    aria-label={t("macros.list.editNamed", { name: macro.name })}
                    onPress={() => onEdit(macro.id)}
                  >
                    {t("macros.list.edit")}
                  </Button>
                ) : null}
                {macro.canDelete ? (
                  <Button
                    variant="ghost"
                    isDisabled={isPending}
                    aria-label={t("macros.list.deleteNamed", { name: macro.name })}
                    onPress={() => setRemoving(macro)}
                  >
                    {t("macros.list.delete")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {runs.length ? (
          <section aria-label={t("macros.list.runs")} className="space-y-2">
            <h3 className="font-semibold text-text-strong">{t("macros.list.runs")}</h3>
            <ul className="space-y-1">
              {runs.map((run) => (
                <li key={run.id}>
                  <button
                    type="button"
                    className="w-full rounded-md px-2 py-1 text-left text-sm hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-primary"
                    onClick={() => onRun(run.id)}
                  >
                    {t("macros.list.oneRun", {
                      name: run.macroName,
                      time: formatDateTime(run.createdAt, format),
                      count: formatNumber(run.counts.total, format),
                    })}{" "}
                    <span className="text-text-muted">{t(`macros.status.${run.status}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      <div className="flex justify-between gap-3">
        {loaded?.canCreate ? (
          <Button variant="secondary" isDisabled={isPending} onPress={onCreate}>
            {t("macros.list.create")}
          </Button>
        ) : (
          <span />
        )}
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
      <ConfirmDialog
        isOpen={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("macros.delete.title")}
        message={t("macros.delete.message", { name: removing?.name ?? "" })}
        confirmLabel={t("common.actions.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={busy}
        onConfirm={() => (removing ? remove(removing) : undefined)}
      />
    </>
  );
}
