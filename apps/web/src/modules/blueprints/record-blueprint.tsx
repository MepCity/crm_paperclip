"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RecordFilesProvider } from "@/components/records/files/record-files-context";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { errorText } from "@/modules/approvals/error-text";
import { COLORS } from "./colors";
import {
  type BlueprintStatus,
  fetchBlueprintStatus,
  type OfferedTransition,
  sendTransition,
} from "./run-api";
import { useStateName } from "./state-name";
import { TransitionForm, transitionHead } from "./transition-form";

/**
 * The process a record is in, or null. A failed request counts as "no process": the server
 * refuses a change of the state field by hand whatever the page shows.
 */
export function useRecordBlueprint(
  orgSlug: string | null | undefined,
  module: string,
  recordId: string | undefined,
): BlueprintStatus | null {
  const enabled = Boolean(orgSlug && recordId);
  const query = useQuery({
    queryKey: ["blueprint", orgSlug, module, recordId],
    queryFn: () => fetchBlueprintStatus(orgSlug ?? "", module, recordId ?? ""),
    enabled,
    retry: false,
  });
  return enabled ? (query.data ?? null) : null;
}

/** One click for transitions that ask for nothing, their form for the others. */
export function useTransitions({
  orgSlug,
  onMoved,
}: {
  orgSlug: string;
  onMoved?: (next: BlueprintStatus | null) => void;
}) {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<{
    module: string;
    recordId: string;
    status: BlueprintStatus;
    transition: OfferedTransition;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  function finished(
    { module, recordId, transition }: NonNullable<typeof open>,
    next: BlueprintStatus | null,
    draft: boolean,
  ) {
    toast({
      variant: "success",
      title: draft
        ? t("blueprints.run.draftSaved")
        : t("blueprints.run.taken", { name: transition.name }),
    });
    queryClient.setQueryData(["blueprint", orgSlug, module, recordId], next);
    // What follows a transition can change anything on the page: tasks, tags, the owner.
    if (!draft) void queryClient.invalidateQueries();
    onMoved?.(next);
    const [only, ...others] = next?.transitions ?? [];
    setOpen(
      !draft && next?.continuous && only?.form.length && !others.length
        ? { module, recordId, status: next, transition: only }
        : null,
    );
  }

  async function start(
    module: string,
    recordId: string,
    status: BlueprintStatus,
    transition: OfferedTransition,
  ) {
    const chosen = { module, recordId, status, transition };
    if (transition.form.length) {
      setOpen(chosen);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const body = transitionHead(status, transition);
      finished(chosen, await sendTransition(orgSlug, module, recordId, body), false);
    } catch (error) {
      toast({ variant: "danger", title: errorText(error, t("blueprints.run.failed")) });
      void queryClient.invalidateQueries({ queryKey: ["blueprint", orgSlug, module, recordId] });
    } finally {
      setBusy(false);
    }
  }

  const dialog = open ? (
    <RecordFilesProvider module={open.module} recordId={open.recordId}>
      <TransitionForm
        key={`${open.recordId}:${open.status.since}:${open.transition.id}`}
        orgSlug={orgSlug}
        module={open.module}
        recordId={open.recordId}
        status={open.status}
        transition={open.transition}
        onClose={() => {
          setOpen(null);
          // Another member may have moved the record while the form was open.
          void queryClient.invalidateQueries({
            queryKey: ["blueprint", orgSlug, open.module, open.recordId],
          });
        }}
        onDone={(next, draft) => finished(open, next, draft)}
      />
    </RecordFilesProvider>
  ) : null;
  return { start, busy, dialog };
}

export function TransitionButton({
  color,
  name,
  disabled,
  onClick,
}: {
  color: OfferedTransition["color"];
  name: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="cursor-pointer rounded px-3 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60"
      style={{ background: COLORS[color] }}
    >
      {name}
    </button>
  );
}

/** The present state of the record and the ways on that are open to the member. */
export function BlueprintStrip({
  orgSlug,
  module,
  recordId,
  status,
  onMoved,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  status: BlueprintStatus;
  onMoved: () => void;
}) {
  const t = useUiTranslations();
  const stateName = useStateName();
  const { start, busy, dialog } = useTransitions({ orgSlug, onMoved });
  return (
    <section
      aria-label={t("blueprints.run.strip", { name: status.name })}
      data-testid="blueprint-strip"
      className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-border bg-surface px-5 py-3"
    >
      <p className="text-text">
        <span className="mr-2 text-sm text-text-muted">{t("blueprints.run.current")}</span>
        <strong>{stateName({ module, field: status.field }, status.state)}</strong>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {status.transitions.map((transition) => (
          <TransitionButton
            key={transition.id}
            color={transition.color}
            name={
              transition.draft
                ? t("blueprints.run.hasDraft", { name: transition.name })
                : transition.name
            }
            disabled={busy}
            onClick={() => void start(module, recordId, status, transition)}
          />
        ))}
        {!status.transitions.length && (
          <span className="text-sm text-text-muted">{t("blueprints.run.none")}</span>
        )}
      </div>
      <span className="ml-auto text-sm text-text-muted">{status.name}</span>
      {dialog}
    </section>
  );
}
