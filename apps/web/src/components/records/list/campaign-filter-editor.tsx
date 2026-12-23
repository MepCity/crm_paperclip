"use client";

import type { CampaignFilterValue } from "@crm/core/records";
import { campaignMemberStatuses } from "@crm/core/records/campaigns";
import { useMemo, useState } from "react";
import { MultiSelect, type MultiSelectOption } from "@/components/ui/multi-select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useAllRecordPages, useViews } from "@/lib/api/client/hooks";
import { useValueText } from "@/lib/api/client/value-text";

export interface CampaignFilterEditorProps {
  value: CampaignFilterValue;
  onChange: (value: CampaignFilterValue) => void;
  campaignOptions?: readonly MultiSelectOption[];
  className?: string;
}

interface CampaignSelectProps {
  options: readonly MultiSelectOption[];
  value: readonly string[];
  onChange: (nextIds: string[]) => void;
  statusMessage?: string;
  warningMessage?: string | null;
}

function CampaignSelect({
  options,
  value,
  onChange,
  statusMessage,
  warningMessage,
}: CampaignSelectProps) {
  const t = useUiTranslations();
  return (
    <div className="flex flex-col gap-1 min-w-0" data-inventory="CX-207">
      <span className="text-xs text-text-muted">{t("recordUi.campaignFilter.campaignName")}</span>
      <MultiSelect
        label={t("recordUi.campaignFilter.campaignName")}
        placeholder={t("recordUi.campaignFilter.selectCampaigns")}
        options={options}
        value={value}
        onChange={onChange}
        statusMessage={statusMessage}
      />
      {warningMessage && (
        <span className="text-xs text-danger" role="alert">
          {warningMessage}
        </span>
      )}
    </div>
  );
}

function DynamicCampaignSelect({
  value,
  onChange,
  warningMessage,
}: {
  value: readonly string[];
  onChange: (nextIds: string[]) => void;
  warningMessage?: string | null;
}) {
  const t = useUiTranslations();
  const viewsQuery = useViews("Campaigns");
  const defaultViewId = useMemo(
    () => viewsQuery.data?.find((view) => view.isDefault)?.id ?? "all-campaigns",
    [viewsQuery.data],
  );

  const listQuery = useMemo(
    () => ({
      viewId: defaultViewId,
      perPage: 100,
      sort: { field: "id", order: "asc" as const },
    }),
    [defaultViewId],
  );

  const campaignsList = useAllRecordPages("Campaigns", listQuery, {
    enabled: Boolean(defaultViewId),
  });

  const options = useMemo(() => {
    if (!campaignsList.data) return [];
    return campaignsList.data.map((record) => ({
      id: record.id,
      label:
        typeof record.fields.Campaign_Name === "string" && record.fields.Campaign_Name
          ? record.fields.Campaign_Name
          : record.id,
    }));
  }, [campaignsList.data]);

  return (
    <CampaignSelect
      options={options}
      value={value}
      onChange={onChange}
      statusMessage={campaignsList.isLoading ? t("recordUi.campaignFilter.loading") : undefined}
      warningMessage={warningMessage}
    />
  );
}

export function CampaignFilterEditor({
  value,
  onChange,
  campaignOptions: propCampaignOptions,
  className = "",
}: CampaignFilterEditorProps) {
  const t = useUiTranslations();
  const valueText = useValueText("Campaign_Members");
  const [warningMessage, setWarningMessage] = useState<string | null>(null);

  const handleCampaignsChange = (nextIds: string[]) => {
    if (nextIds.length > 5) {
      setWarningMessage(t("recordUi.campaignFilter.max5"));
      onChange({
        ...value,
        campaignIds: nextIds.slice(0, 5),
      });
      return;
    }
    setWarningMessage(null);
    onChange({
      ...value,
      campaignIds: nextIds,
    });
  };

  const handleMemberStatusChange = (nextStatuses: string[]) => {
    onChange({
      ...value,
      memberStatuses: nextStatuses.length > 0 ? nextStatuses : undefined,
    });
  };

  return (
    <div className={`campaign-filter-editor flex flex-col gap-2 min-w-0 w-full ${className}`}>
      {propCampaignOptions ? (
        <CampaignSelect
          options={propCampaignOptions}
          value={value.campaignIds}
          onChange={handleCampaignsChange}
          warningMessage={warningMessage}
        />
      ) : (
        <DynamicCampaignSelect
          value={value.campaignIds}
          onChange={handleCampaignsChange}
          warningMessage={warningMessage}
        />
      )}

      <div className="flex flex-col gap-1 min-w-0" data-inventory="CX-209">
        <span className="text-xs text-text-muted">{t("records.utilities.memberStatus")}</span>
        <MultiSelect
          label={t("records.utilities.memberStatus")}
          placeholder={t("recordUi.campaignFilter.selectMemberStatus")}
          options={campaignMemberStatuses.map((id) => ({
            id,
            label: valueText("Member_Status", id),
          }))}
          value={value.memberStatuses ?? []}
          onChange={handleMemberStatusChange}
        />
      </div>
    </div>
  );
}

export default CampaignFilterEditor;
