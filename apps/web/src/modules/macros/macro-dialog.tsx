"use client";

import { isAppError, ValidationError } from "@crm/core/errors";
import type { ModuleApiName } from "@crm/core/records";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import { MacroRunView } from "./macro-run";
import { MacroSteps } from "./macro-steps";
import { createMacroPort, type MacroDetail, type MacroPort } from "./port";

/** The window of one macro: what it will do, then how its run goes. */
export function MacroDialog({
  orgSlug,
  module,
  recordIds = [],
  show,
  port: givenPort,
  onDone,
  onClose,
}: {
  orgSlug: string;
  module: ModuleApiName;
  recordIds?: readonly string[];
  /** A macro to look at and run, or a run to follow. */
  show: { macro: string } | { run: string };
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
  const [macroId] = useState("macro" in show ? show.macro : null);
  const [run, setRun] = useState("run" in show ? show.run : null);
  const [macro, setMacro] = useState<MacroDetail | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const failed = t("macros.failed");
  const messageOf = useCallback(
    (failure: unknown) => (isAppError(failure) ? failure.message : failed),
    [failed],
  );
  useEffect(() => {
    if (!macroId) return;
    let live = true;
    port.get(macroId).then(
      (found) => live && setMacro(found),
      (failure) => live && setError(messageOf(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, macroId, messageOf]);
  const finished = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: apiKeys.module(orgSlug, module) });
    void queryClient.invalidateQueries({ queryKey: apiKeys.module(orgSlug, "Tasks") });
    void queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) });
    onDone?.();
  }, [queryClient, orgSlug, module, onDone]);
  async function start(id: string) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      setRun((await port.start(id, ids)).id);
    } catch (failure) {
      const said = failure instanceof ValidationError && Object.values(failure.fieldErrors).flat();
      setError(said ? said.join(" ") : messageOf(failure));
    } finally {
      setPending(false);
    }
  }
  return (
    <DialogFrame
      title={run ? t("macros.run.title") : (macro?.name ?? t("macros.title"))}
      wide={run !== null}
      onClose={() => !pending && onClose()}
    >
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {run ? (
        <MacroRunView
          key={run}
          port={port}
          orgSlug={orgSlug}
          module={module}
          id={run}
          messageOf={messageOf}
          onFinished={finished}
          onClose={onClose}
        />
      ) : (
        <>
          {!macro && !error ? <Spinner /> : null}
          {macro ? (
            <div className="space-y-4 overflow-y-auto">
              {macro.description ? (
                <p className="whitespace-pre-wrap text-text-muted">{macro.description}</p>
              ) : null}
              <p>{t("macros.review.records", { count: ids.length })}</p>
              <MacroSteps module={module} steps={macro.steps} />
              {macro.isMine ? null : (
                <p className="text-sm text-text-muted">{t("macros.review.yourRights")}</p>
              )}
            </div>
          ) : null}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" isDisabled={pending} onPress={onClose}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              isPending={pending}
              isDisabled={!macro || macro.steps.every(({ problem }) => problem !== null)}
              onPress={() => macro && void start(macro.id)}
            >
              {t("macros.review.run")}
            </Button>
          </div>
        </>
      )}
    </DialogFrame>
  );
}
