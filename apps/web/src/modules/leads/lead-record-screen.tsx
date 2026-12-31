"use client";
import { useCallback } from "react";
import { useCampaignsCard } from "@/components/records/campaigns/campaigns-card";
import {
  RecordDetailScreen,
  type RecordDetailScreenProps,
} from "@/components/records/detail/record-detail-screen";
import { useCrmTranslate, useLocalizedDefinition } from "./crm-i18n";
import { leadsScreenDefinition } from "./definition";
import { leadsDetailTexts } from "./leads-detail-texts";
import { createLeadsRelatedLists } from "./leads-related-lists";

export type { RecordDetailPaths as LeadRecordPaths } from "@/components/records/detail/record-detail-screen";
export function LeadRecordScreen({
  definition = leadsScreenDefinition,
  ...props
}: Omit<RecordDetailScreenProps, "definition"> & {
  definition?: RecordDetailScreenProps["definition"];
}) {
  const t = useCrmTranslate();
  const localized = useLocalizedDefinition(definition, leadsDetailTexts);
  const campaigns = useCampaignsCard("Leads", props.recordId);
  const buildRelatedLists = useCallback(
    () => createLeadsRelatedLists({ onAddCampaigns: campaigns.onAdd }, t),
    [campaigns.onAdd, t],
  );
  return (
    <>
      <RecordDetailScreen {...props} definition={localized} buildRelatedLists={buildRelatedLists} />
      {campaigns.dialog}
    </>
  );
}
