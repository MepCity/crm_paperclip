"use client";

import type { FieldDefinition, ModuleApiName } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useDeduplicate } from "@/lib/api/client/hooks";
import { defaultDedupSelection, resolveDedupFields, toggleDedupSelection } from "./dedup-config";
import {
  DedupConfirmDialog,
  DedupConflictPopup,
  DedupFieldDialog,
  DedupProgressDialog,
} from "./dedup-dialogs";

type JobPhase = "fields" | "confirm" | "progress" | "waiting" | "conflict";

type JobOutcome = {
  mergedGroups: number;
  removedRecords: number;
  conflictCount: number;
};

export interface DeduplicateJobProps {
  module: ModuleApiName;
  pluralLabel: string;
  fields: readonly FieldDefinition[];
  /** Where the conflict groups of the chosen fields are resolved. */
  conflictGroupsHref: (fields: readonly string[]) => string;
  onClose: () => void;
}

/**
 * Module-wide cleanup started from the list Actions menu: field choice, confirmation, the
 * running notice, and the conflict popup that hands over to the conflict groups screen.
 */
export function DeduplicateJob({
  module,
  pluralLabel: rawPluralLabel,
  fields,
  conflictGroupsHref,
  onClose,
}: DeduplicateJobProps) {
  const t = useUiTranslations();
  const metadataDisplay = useMetadataDisplayAdapter();
  const pluralLabel = metadataDisplay.getModulePlural(module, rawPluralLabel);
  const router = useRouter();
  const dedupMutation = useDeduplicate(module);
  const panelFields = useMemo(() => resolveDedupFields(module, fields), [module, fields]);
  const displayPanelFields = useMemo(
    () => panelFields.map((field) => metadataDisplay.adaptField(module, field)),
    [panelFields, metadataDisplay, module],
  );
  const [selected, setSelected] = useState<readonly string[]>(() =>
    defaultDedupSelection(module, panelFields),
  );
  const [phase, setPhase] = useState<JobPhase>("fields");
  const [outcome, setOutcome] = useState<JobOutcome | null>(null);
  const settled = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  /** Shows what the cleanup achieved once the running notice has been acknowledged. */
  const present = useCallback(
    (next: JobOutcome) => {
      if (next.conflictCount > 0) {
        setPhase("conflict");
        return;
      }
      toast({
        variant: "success",
        title: t("recordTools.dedup.title", { plural: pluralLabel }),
        message: t("recordTools.dedup.summary", {
          groups: next.mergedGroups,
          records: next.removedRecords,
        }),
      });
      onClose();
    },
    [pluralLabel, onClose, t],
  );

  useEffect(() => {
    if (dedupMutation.status === "pending") {
      settled.current = false;
      return;
    }
    if (settled.current) return;
    if (dedupMutation.status === "success") {
      settled.current = true;
      const result = dedupMutation.data;
      const next: JobOutcome = {
        mergedGroups: result.mergedGroups,
        removedRecords: result.removedRecords,
        conflictCount: result.conflicts.length,
      };
      setOutcome(next);
      // The notice keeps the result until the user acknowledges it with OK, so the
      // acknowledgment is never swallowed by a cleanup that finishes first.
      if (phaseRef.current !== "progress") present(next);
      return;
    }
    if (dedupMutation.status === "error") {
      settled.current = true;
      toast({
        variant: "danger",
        title: t("recordTools.dedup.failedTitle"),
        message:
          dedupMutation.error instanceof Error
            ? dedupMutation.error.message
            : t("recordTools.dedup.failed"),
      });
      setPhase("fields");
    }
  }, [dedupMutation.status, dedupMutation.data, dedupMutation.error, present, t]);

  function dismissNotice() {
    if (outcome) present(outcome);
    else setPhase("waiting");
  }

  if (phase === "confirm") {
    return (
      <DedupConfirmDialog
        pluralLabel={pluralLabel}
        onCancel={onClose}
        onProceed={() => {
          setPhase("progress");
          dedupMutation.mutate(selected);
        }}
      />
    );
  }

  if (phase === "progress") {
    return <DedupProgressDialog onDismiss={dismissNotice} />;
  }

  // Acknowledged before the cleanup finished: the result is shown as soon as it lands.
  if (phase === "waiting") return null;

  if (phase === "conflict" && outcome) {
    return (
      <DedupConflictPopup
        pluralLabel={pluralLabel}
        summary={t("recordTools.dedup.summary", {
          groups: outcome.mergedGroups,
          records: outcome.removedRecords,
        })}
        conflictMessage={t("recordTools.dedup.conflictPopup", { plural: pluralLabel })}
        onLater={onClose}
        onResolveNow={() => router.push(conflictGroupsHref(selected))}
      />
    );
  }

  return (
    <DedupFieldDialog
      pluralLabel={pluralLabel}
      panelFields={displayPanelFields}
      selected={selected}
      onToggle={(apiName) =>
        setSelected((current) => toggleDedupSelection(current, apiName) ?? current)
      }
      onSubmit={() => setPhase("confirm")}
      onCancel={onClose}
    />
  );
}
