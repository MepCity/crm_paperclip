"use client";

import { isAppError } from "@crm/core/errors";
import type { FieldDefinition, ModuleApiName, RecordId } from "@crm/core/records";
import { useCallback, useRef, useState } from "react";
import { StatusRibbon } from "@/components/records/detail/status-ribbon";
import { useUpdateRecord } from "@/lib/api/client/hooks";
import { useCrmTranslate } from "@/modules/leads/crm-i18n";
import {
  buildLeadStatusStages,
  buildLeadStatusTerminalGroups,
  buildLeadsStatusRibbonLabels,
} from "@/modules/leads/leads-status-ribbon";

export type LeadStatusRibbonSectionProps = {
  module: ModuleApiName;
  recordId: RecordId;
  field: FieldDefinition;
  value: string | null;
  onValueChange: (value: string | null | undefined) => void;
  /** The viewer may not change the record (record access, a lock or a pending approval), or the field. */
  readOnly?: boolean;
  /** Asked before the change is saved; throws to refuse it. */
  beforeSave?: (input: { Lead_Status: string | null }) => Promise<void>;
};

export function LeadStatusRibbonSection({
  module,
  recordId,
  field,
  value,
  onValueChange,
  readOnly = false,
  beforeSave,
}: LeadStatusRibbonSectionProps) {
  const update = useUpdateRecord(module);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const t = useCrmTranslate();
  const stages = buildLeadStatusStages(field, t);
  const terminalGroups = buildLeadStatusTerminalGroups(stages, t);
  const busy = update.isPending;
  // Two clicks can arrive before React draws the pending state.
  const saving = useRef(false);

  const handleSelect = useCallback(
    async (next: string | null) => {
      if (next === value || readOnly || saving.current) return;
      saving.current = true;
      const previous = value;
      onValueChange(next);
      setErrorMessage(null);
      try {
        if (beforeSave) await beforeSave({ Lead_Status: next });
        await update.mutateAsync({ id: recordId, input: { Lead_Status: next } });
      } catch (error) {
        onValueChange(previous);
        setErrorMessage(
          isAppError(error) ? error.message : t("crm.leads.statusRibbon.updateFailed"),
        );
      } finally {
        saving.current = false;
        onValueChange(undefined);
      }
    },
    [beforeSave, onValueChange, readOnly, recordId, t, update, value],
  );

  return (
    <div className="flex flex-col gap-1" data-lead-status-ribbon>
      <StatusRibbon
        stages={stages}
        value={value}
        terminalGroups={terminalGroups}
        labels={buildLeadsStatusRibbonLabels(t)}
        onSelect={(next) => {
          void handleSelect(next);
        }}
        isDisabled={busy || readOnly}
      />
      {errorMessage ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
