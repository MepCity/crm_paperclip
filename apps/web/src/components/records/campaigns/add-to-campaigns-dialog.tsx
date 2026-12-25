"use client";

import { campaignMemberStatuses, type RecordService } from "@crm/core/records";
import { useState } from "react";
import { RecordChoice } from "@/components/ui/record-choice";
import type { ClientRecordService } from "@/lib/api/client/provider";
import { FormErrorBanner } from "../form/form-error-banner";
import { SelectRecordDialog } from "../form/select-record-dialog";
import "../form/form.css";
import "./add-to-campaigns-dialog.css";
import { useUiTranslations } from "@/i18n/client-provider";
import { useValueText } from "@/lib/api/client/value-text";
import { useAddToCampaigns } from "./use-add-to-campaigns";

export interface AddToCampaignsDialogProps {
  module: "Leads" | "Contacts";
  recordIds: string | readonly string[];
  recordService?: RecordService | ClientRecordService;
  /** Number of memberships created by this dialog, including a partially successful retry. */
  onDone: (createdCount: number) => void;
  onCancel: () => void;
}

/** Provisional dialog chrome under the Campaigns links observation boundary. */
export function AddToCampaignsDialog({
  module,
  recordIds,
  recordService,
  onDone,
  onCancel,
}: AddToCampaignsDialogProps) {
  const t = useUiTranslations();
  const valueText = useValueText("Campaign_Members");
  const { add, busy, error, pending, service } = useAddToCampaigns({
    module,
    recordIds,
    recordService,
    onDone,
  });
  const [status, setStatus] = useState<string | null>(null);

  return (
    <SelectRecordDialog
      module="Campaigns"
      nameField="Campaign_Name"
      selection="multiple"
      title={t("records.chrome.addCampaigns")}
      doneLabel={t("records.links.addConfirm")}
      recordService={service ?? undefined}
      isSubmitting={pending}
      onDone={(campaigns) => void add(campaigns, status)}
      onCancel={() => {
        if (!busy.current) onCancel();
      }}
      beforeSearch={
        <div className="add-to-campaigns-options">
          <RecordChoice
            label={t("records.utilities.memberStatus")}
            value={status}
            onChange={setStatus}
            disabled={pending}
            options={[
              { value: null, label: t("records.form.multiselectNone") },
              ...campaignMemberStatuses.map((value) => ({
                value,
                label: valueText("Member_Status", value),
              })),
            ]}
          />
          {error ? <FormErrorBanner>{error}</FormErrorBanner> : null}
        </div>
      }
    />
  );
}
