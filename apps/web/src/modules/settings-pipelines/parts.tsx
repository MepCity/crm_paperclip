"use client";

import { ArrowDown, ArrowUp, ThumbsDown, ThumbsUp } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";

export function usePipelineText() {
  const t = useUiTranslations();
  return (key: string, values?: MessageValues) =>
    t(`settings.pipelines.${key}` as MessageKey, values);
}

/** Runs one change; keeps the answer of a refused one. */
export function useChange() {
  const t = useUiTranslations();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<ActionState>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const state = await work();
      if (state.status !== "error") return true;
      setError(Object.values(state.fieldErrors ?? {})[0]?.[0] ?? state.message);
    } catch {
      setError(t("settings.saveError"));
    } finally {
      setBusy(false);
    }
    return false;
  }
  return { busy, error, run, clear: () => setError(null) };
}

export function PipelineModal({
  title,
  busy,
  error,
  canSave,
  saveLabel,
  danger,
  wide,
  onSave,
  onClose,
  children,
}: {
  title: string;
  busy: boolean;
  error: string | null;
  canSave: boolean;
  saveLabel: string;
  danger?: boolean;
  wide?: boolean;
  onSave: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const text = usePipelineText();
  const titleId = useId();
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && !busy && onClose()}
      panelStyle={{
        width: `min(${wide ? 900 : 640}px, 95vw)`,
        maxHeight: "95dvh",
        overflow: "auto",
      }}
    >
      <form
        className="space-y-5 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave && !busy) onSave();
        }}
      >
        <h2 id={titleId} className="text-xl font-semibold text-text">
          {title}
        </h2>
        {children}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <footer className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            {text("cancel")}
          </Button>
          <Button
            type="submit"
            variant={danger ? "danger" : "primary"}
            isDisabled={!canSave}
            isPending={busy}
          >
            {saveLabel}
          </Button>
        </footer>
      </form>
    </TopAlignedModal>
  );
}

export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

export function MoveButtons({
  name,
  index,
  count,
  disabled,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (to: number) => void;
}) {
  const text = usePipelineText();
  return (
    <span className="inline-flex">
      <Button
        variant="ghost"
        size="sm"
        aria-label={text("moveUp", { name })}
        isDisabled={disabled || index === 0}
        onPress={() => onMove(index - 1)}
      >
        <ArrowUp className="size-4" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={text("moveDown", { name })}
        isDisabled={disabled || index === count - 1}
        onPress={() => onMove(index + 1)}
      >
        <ArrowDown className="size-4" aria-hidden="true" />
      </Button>
    </span>
  );
}

export function StageMark({ category }: { category: string | undefined }) {
  if (category === "Closed Won")
    return <ThumbsUp className="inline size-4 text-success" aria-hidden="true" />;
  if (category === "Closed Lost")
    return <ThumbsDown className="inline size-4 text-danger" aria-hidden="true" />;
  return null;
}
