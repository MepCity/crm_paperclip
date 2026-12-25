import { ValidationError } from "@crm/core/errors";
import type { ModuleRecordReference, RecordService } from "@crm/core/records";
import { useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  type ClientRecordService,
  useOptionalClientRecordService,
} from "@/lib/api/client/provider";

/** Makes people members of campaigns; those who are members already are left as they are. */
export function useAddToCampaigns({
  module,
  recordIds,
  recordService,
  onDone,
}: {
  module: "Leads" | "Contacts";
  recordIds: string | readonly string[];
  recordService?: RecordService | ClientRecordService;
  onDone: (createdCount: number) => void;
}) {
  const t = useUiTranslations();
  const clientService = useOptionalClientRecordService();
  const service = recordService ?? clientService;
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const createdCount = useRef(0);

  async function add(campaigns: readonly ModuleRecordReference[], status: string | null) {
    if (busy.current) return;
    if (!service) {
      setError(t("recordUi.campaigns.serviceUnavailable"));
      return;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const ids = new Set(typeof recordIds === "string" ? [recordIds] : recordIds);
      for (const campaign of campaigns) {
        for (const id of ids) {
          const query = {
            viewId: "all-campaign-members",
            filters: {
              groupOperator: "and",
              group: [
                { field: "Campaign", comparator: "equal", value: campaign.id },
                { field: module === "Leads" ? "Lead" : "Contact", comparator: "equal", value: id },
              ],
            },
          } as const;
          if (await service.count("Campaign_Members", query)) continue;
          try {
            await service.create("Campaign_Members", {
              Campaign: { module: "Campaigns", id: campaign.id },
              [module === "Leads" ? "Lead" : "Contact"]: { module, id },
              Member_Status: status,
            });
            createdCount.current += 1;
          } catch (failure) {
            // A concurrent add may have created this pair since the initial check.
            if (!(await service.count("Campaign_Members", query))) throw failure;
          }
        }
      }
    } catch (failure) {
      setError(
        failure instanceof ValidationError
          ? (Object.values(failure.fieldErrors).flat()[0] ?? failure.message)
          : failure instanceof Error
            ? failure.message
            : t("recordUi.campaigns.addFailed"),
      );
      return;
    } finally {
      busy.current = false;
      setPending(false);
    }
    onDone(createdCount.current);
  }

  return { add, busy, error, pending, service };
}
