"use client";

import { campaignMemberStatuses, type FieldValue } from "@crm/core/records";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { RecordChoice } from "@/components/ui/record-choice";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModule } from "@/lib/api/client/hooks";
import { useValueText } from "@/lib/api/client/value-text";
import { FieldInput } from "../form/field-input";
import { FormErrorBanner } from "../form/form-error-banner";
import { QuickCreateDialog } from "../form/quick-create-dialog";
import { useAddToCampaigns } from "./use-add-to-campaigns";

/** Gives the ticked people one campaign, which exists already or is made first. */
export function AssignCampaignDialog({
  module,
  recordIds,
  start,
  onDone,
  onCancel,
}: {
  module: "Leads" | "Contacts";
  recordIds: readonly string[];
  start: "existing" | "new";
  onDone: (createdCount: number) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const valueText = useValueText("Campaign_Members");
  const { add, error, pending } = useAddToCampaigns({ module, recordIds, onDone });
  const [creating, setCreating] = useState(start === "new");
  const [campaign, setCampaign] = useState<FieldValue>(null);
  const [status, setStatus] = useState<string | null>(campaignMemberStatuses[0]);
  const metadata = useModule("Campaigns").data;
  const field = useMemo(
    () => ({
      apiName: "Campaign",
      label: t("recordUi.campaigns.assign"),
      dataType: "lookup" as const,
      required: true,
      readOnly: false,
      unique: false,
      massUpdate: false,
      views: { view: true, create: true, edit: true, quickCreate: true },
      lookup: { module: "Campaigns" },
    }),
    [t],
  );
  const chosen =
    typeof campaign === "object" && campaign && "module" in campaign && "id" in campaign
      ? { module: "Campaigns" as const, id: String(campaign.id) }
      : null;

  if (creating)
    return metadata ? (
      <QuickCreateDialog
        module="Campaigns"
        metadata={metadata}
        nameField="Campaign_Name"
        initialName=""
        onCancel={onCancel}
        onCreated={(record) => {
          setCampaign({
            module: "Campaigns",
            id: record.id,
            name: String(record.fields.Campaign_Name ?? ""),
          });
          setCreating(false);
        }}
      />
    ) : null;
  return (
    <TopAlignedModal
      isOpen
      isDismissable={!pending}
      aria-labelledby="assign-campaign-title"
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
    >
      <form
        className="space-y-5 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (chosen) void add([chosen], status);
        }}
      >
        <h2 id="assign-campaign-title" className="text-xl font-semibold text-text">
          {t("records.chrome.addCampaigns")}
        </h2>
        {error ? <FormErrorBanner>{error}</FormErrorBanner> : null}
        <FieldInput
          id="assign-campaign"
          field={field}
          value={campaign}
          onChange={setCampaign}
          disabled={pending}
        />
        <RecordChoice
          label={t("recordUi.campaigns.chooseStatus")}
          value={status}
          onChange={setStatus}
          disabled={pending}
          options={campaignMemberStatuses.map((value) => ({
            value,
            label: valueText("Member_Status", value),
          }))}
        />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={pending} onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!chosen} isPending={pending}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
