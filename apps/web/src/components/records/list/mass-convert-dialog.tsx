"use client";

import type { ConvertLeadInput } from "@crm/core/records";
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectItem } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useConvertLead, useModule } from "@/lib/api/client/hooks";
import { useClientRecordService } from "@/lib/api/client/provider";
import { dealStart } from "@/lib/records/deal-start";
import { readLeadMatches } from "@/modules/leads/lead-matches";
import { BulkDialog, useBulkRun } from "./bulk-dialog";

/**
 * Converts every selected lead with the rules of the single conversion page, one stored change
 * per lead. A contact with the lead's email, or an account with its company name, is reused, so
 * several leads of one company (also within this run) end up under a single account.
 */
export function MassConvertDialog({
  leadIds,
  onClose,
  onDone,
}: {
  leadIds: readonly string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const service = useClientRecordService();
  const convert = useConvertLead();
  const deals = useModule("Deals");
  const bulk = useBulkRun(leadIds);
  const [withDeal, setWithDeal] = useState(false);
  const [closingDate, setClosingDate] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState<string | null>(null);
  const start = dealStart(deals.data, { pipeline, stage });
  const { stages, stage: dealStage } = start;

  async function convertOne(leadId: string) {
    const lead = await service.get("Leads", leadId);
    const company = String(lead.fields.Company ?? "").trim();
    const matches = await readLeadMatches(service, lead);
    // Emails are unique on contacts, so a known email means that contact, with its own account.
    const contact = matches.contactByEmail ? matches.contacts[0] : undefined;
    const accountId = contact?.account?.id ?? matches.accounts[0]?.reference.id;
    const input: ConvertLeadInput = {
      ...(accountId
        ? { account: { reuseId: accountId } }
        : company
          ? { account: { create: {} } }
          : {}),
      contact: contact ? { reuseId: contact.reference.id } : { create: {} },
      ...(withDeal
        ? {
            deal: {
              create: {
                Deal_Name: company || String(lead.fields.Full_Name ?? ""),
                Closing_Date: closingDate,
                ...start.fields,
              },
            },
          }
        : {}),
    };
    await convert.mutateAsync({ leadId, input });
  }

  async function submit() {
    if (!(await bulk.run(convertOne))) return;
    toast({
      variant: "success",
      title: t("records.chrome.massConvert"),
      message: t("records.bulk.converted", { count: leadIds.length }),
    });
    onDone();
  }

  return (
    <BulkDialog
      title={t("records.chrome.massConvert")}
      confirmLabel={t("records.convert.convertButton")}
      total={leadIds.length}
      bulk={bulk}
      canConfirm={!withDeal || Boolean(closingDate && dealStage)}
      onConfirm={() => void submit()}
      onClose={() => (bulk.doneCount() > 0 ? onDone() : onClose())}
    >
      <p className="text-md text-text">
        {t("records.bulk.convertHelp", { count: leadIds.length })}
      </p>
      <Checkbox
        label={t("records.bulk.convertDeal")}
        isSelected={withDeal}
        isDisabled={bulk.busy}
        onChange={setWithDeal}
      />
      {withDeal ? (
        <>
          <DatePicker
            label={t("records.convert.closingDate")}
            isRequired
            value={closingDate}
            onChange={setClosingDate}
          />
          {start.pipelines.length ? (
            <Select
              label={t("settings.pipelines.choose")}
              isRequired
              items={start.pipelines}
              selectedKey={start.pipeline ?? null}
              onSelectionChange={(key) => setPipeline(key === null ? null : String(key))}
            >
              {(item) => <SelectItem id={item.id}>{item.label}</SelectItem>}
            </Select>
          ) : null}
          <Select
            label={t("records.convert.stage")}
            isRequired
            items={stages.map((option) => ({ ...option, id: option.storedValue }))}
            selectedKey={dealStage}
            onSelectionChange={(key) => setStage(key === null ? null : String(key))}
          >
            {(item) => <SelectItem id={item.id}>{item.displayValue}</SelectItem>}
          </Select>
        </>
      ) : null}
    </BulkDialog>
  );
}
