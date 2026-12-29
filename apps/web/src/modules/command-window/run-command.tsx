"use client";

import type { ScriptFailure } from "@crm/core/client-code/model";
import { isAppError } from "@crm/core/errors";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { callAsPerson, fetchResource, reportFailure } from "@/modules/client-code/api";
import { ScriptFrame } from "@/modules/client-code/frame";
import { moduleEntryByTab } from "@/modules/directory";
import { fetchCommand } from "./api";

const RECORD_ID = /^(\d{6,}|[0-9a-f-]{36})$/i;

/** Which page a command was started on. */
export function pageOf(pathname: string): {
  path: string;
  module: string | null;
  recordId: string | null;
} {
  const [, , , place, tab, id] = pathname.split("/").map(decodeURIComponent);
  const screen = place === "tab" && tab ? moduleEntryByTab(tab) : undefined;
  return {
    path: pathname,
    module: screen?.apiName ?? null,
    recordId: screen && id && RECORD_ID.test(id) ? id : null,
  };
}

/** Starts the commands administrators wrote, each in a sandbox of its own (ADR 0034). */
export function useCommandRunner(
  orgSlug: string,
  userId: string,
): { run: (id: string, pathname: string) => void; question: ReactNode } {
  const t = useUiTranslations();
  const [question, setQuestion] = useState<{
    name: string;
    text: string;
    answer: (yes: boolean) => void;
  } | null>(null);
  const running = useRef<ScriptFrame | null>(null);
  const starting = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      running.current?.close();
    };
  }, []);

  const start = useCallback(
    async (id: string, pathname: string) => {
      const command = await fetchCommand(orgSlug, id);
      const fail = (failure: ScriptFailure) => {
        if (gone.current) return;
        const where = failure.line ? ` ${t("clientCode.line", { line: failure.line })}` : "";
        toast({
          variant: "danger",
          title: command.name,
          message: `${t(`clientCode.failure.${failure.reason}`)} ${failure.message}${where}`,
        });
        void reportFailure(orgSlug, id, failure).catch(() => {});
      };
      const resources: string[] = [];
      try {
        for (const file of command.resources)
          resources.push(await fetchResource(orgSlug, file.id, file.version));
      } catch {
        return fail({ reason: "files", message: "", line: null });
      }
      if (gone.current) return;
      const texts = {
        over: t("clientCode.texts.over"),
        changes: t("clientCode.texts.changes"),
        calls: t("clientCode.texts.calls"),
        questions: t("clientCode.texts.questions"),
        notHere: t("clientCode.texts.notHere"),
        failed: t("clientCode.texts.failed"),
        readOnly: t("clientCode.texts.readOnly", { field: "{field}" }),
        wrong: t("clientCode.texts.wrong"),
      };
      const frame = new ScriptFrame({ code: command.code, resources, texts }, fail);
      running.current = frame;
      const say = (tone: string, text: string) => {
        if (text.trim() && !gone.current)
          toast({
            variant: tone === "danger" || tone === "success" ? tone : "info",
            title: command.name,
            message: text,
          });
      };
      const outcome = await frame.fire(
        {
          can: [],
          fields: {},
          info: { kind: "command", ...pageOf(pathname), user: { id: userId } },
        },
        { name: command.event },
        {
          changes: (changes) => {
            for (const change of changes) if (change[0] === "message") say(change[1], change[2]);
          },
          call: (request) => callAsPerson(orgSlug, { kind: "script", id }, request),
          ask: (text) =>
            new Promise((resolve) => {
              if (gone.current) resolve(false);
              else setQuestion({ name: command.name, text, answer: resolve });
            }),
          // For the author, who has the browser's own tools.
          log: (lines) => {
            for (const line of lines) console.info(`[${command.name}]`, line);
          },
        },
      );
      setQuestion(null);
      frame.close();
      running.current = null;
      if (!outcome.ok) fail(outcome.failure);
      else if (outcome.stop) say("warning", outcome.stop);
    },
    [orgSlug, t, userId],
  );

  const run = useCallback(
    (id: string, pathname: string) => {
      // One at a time: the second press of an impatient person must not create a second record.
      if (starting.current) return;
      starting.current = true;
      void start(id, pathname)
        .catch((error: unknown) =>
          toast({
            variant: "danger",
            title: isAppError(error) ? error.message : t("commands.failed"),
          }),
        )
        .finally(() => {
          starting.current = false;
        });
    },
    [start, t],
  );

  return {
    run,
    question: question ? (
      <ConfirmDialog
        isOpen
        title={t("clientCode.asks", { name: question.name })}
        message={question.text}
        confirmLabel={t("clientCode.yes")}
        cancelLabel={t("clientCode.no")}
        onConfirm={() => question.answer(true)}
        onOpenChange={(open) => {
          if (open) return;
          question.answer(false);
          setQuestion(null);
        }}
      />
    ) : null,
  };
}
