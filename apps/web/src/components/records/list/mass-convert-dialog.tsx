"use client";

import type { ConvertLeadInput } from "@crm/core/records";
import { sameText } from "@crm/core/text";
import { useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectItem } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useConvertLead, useModule } from "@/lib/api/client/hooks";
import { useClientRecordService } from "@/lib/api/client/provider";
import { BulkDialog, useBulkRun } from "./bulk-dialog";

/**
 * Converts every selected lead with the rules of the single conversion page. The account of a
 * lead is the existing one with the same name, if there is one, so several leads of one company
 * (also within this run) end up under a single account.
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
  const accountViewId = useRef<string | null>(null);
  const [withDeal, setWithDeal] = useState(false);
  const [closingDate, setClosingDate] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const stages = deals.data?.fields.find((field) => field.apiName === "Stage")?.picklist ?? [];
  const dealStage = stage ?? stages[0]?.storedValue ?? "";

  async function existingAccount(company: string): Promise<string | null> {
    if (!accountViewId.current) {
      const views = await service.listViews("Accounts");
      accountViewId.current = views.find((view) => view.isDefault)?.id ?? null;
    }
    if (!accountViewId.current) return null;
    const { records } = await service.list("Accounts", {
      viewId: accountViewId.current,
      page: 1,
      perPage: 10,
      fields: ["Account_Name"],
      filters: { field: "Account_Name", comparator: "equal", value: company },
    });
    return records.find((item) => sameText(String(item.fields.Account_Name), company))?.id ?? null;
  }

  async function convertOne(leadId: string) {
    const lead = await service.get("Leads", leadId);
    const company = String(lead.fields.Company ?? "").trim();
    const accountId = company ? await existingAccount(company) : null;
    const input: ConvertLeadInput = {
      ...(company ? { account: accountId ? { reuseId: accountId } : { create: {} } } : {}),
      contact: { create: {} },
      ...(withDeal
        ? {
            deal: {
              create: {
                Deal_Name: company || String(lead.fields.Full_Name ?? ""),
                Closing_Date: closingDate,
                Stage: dealStage,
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
