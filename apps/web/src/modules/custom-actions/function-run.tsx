"use client";

import { ValidationError } from "@crm/core/errors";
import type { ButtonResult } from "@crm/core/functions";
import { useId, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { errorText } from "@/modules/approvals/error-text";

interface Shown {
  title: string;
  /** Null while the function runs. */
  answer: ButtonResult | { problem: string } | null;
}

/** Runs the function of a button and shows what it gave back, or why it did not end well. */
export function useFunctionRun(onClosed: () => void) {
  const t = useUiTranslations();
  const titleId = useId();
  const running = useRef(false);
  const [shown, setShown] = useState<Shown | null>(null);

  async function run(title: string, ask: () => Promise<ButtonResult>) {
    if (running.current) return;
    running.current = true;
    setShown({ title, answer: null });
    try {
      setShown({ title, answer: await ask() });
    } catch (error) {
      const [reasons] = error instanceof ValidationError ? Object.values(error.fieldErrors) : [];
      const problem = reasons?.[0] ?? errorText(error, t("customActions.run.failed"));
      setShown({ title, answer: { problem } });
    } finally {
      running.current = false;
    }
  }
  const close = () => {
    setShown(null);
    onClosed();
  };
  const answer = shown?.answer ?? null;
  const dialog = shown ? (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (!open && answer) close();
      }}
      panelStyle={{ width: "min(560px, 95vw)" }}
    >
      <div className="space-y-5 p-8" aria-busy={!answer}>
        <h2 id={titleId} className="text-xl font-semibold text-text">
          {shown.title}
        </h2>
        {!answer ? (
          <p role="status" className="flex items-center gap-3 text-text">
            <Spinner className="size-5" />
            {t("customActions.run.running")}
          </p>
        ) : "problem" in answer ? (
          <Alert variant="danger">{answer.problem}</Alert>
        ) : (
          <FunctionAnswer answer={answer} />
        )}
        {answer ? (
          <div className="flex justify-end">
            <Button onPress={close}>{t("customActions.run.close")}</Button>
          </div>
        ) : null}
      </div>
    </TopAlignedModal>
  ) : null;
  return { run, dialog };
}

export function FunctionAnswer({ answer }: { answer: ButtonResult }) {
  const t = useUiTranslations();
  return answer.ok ? (
    <Result value={answer.result} />
  ) : (
    <Alert variant="danger">
      {t("customActions.run.stopped")}{" "}
      {answer.refusal ?? (answer.reason ? t(`functions.reason.${answer.reason}`) : null)}
    </Alert>
  );
}

function Result({ value }: { value: unknown }) {
  const t = useUiTranslations();
  if (value === null || value === undefined || value === "")
    return (
      <p role="status" className="text-text">
        {t("customActions.run.done")}
      </p>
    );
  const plain = typeof value !== "object";
  return (
    <div
      role="status"
      className={`max-h-96 overflow-auto whitespace-pre-wrap break-words text-text ${plain ? "" : "font-mono text-sm"}`}
    >
      {plain ? String(value) : JSON.stringify(value, null, 2)}
    </div>
  );
}
