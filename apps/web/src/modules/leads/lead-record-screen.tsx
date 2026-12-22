"use client";
import { useCallback } from "react";
import { useCampaignsCard } from "@/components/records/campaigns/campaigns-card";
import {
  RecordDetailScreen,
  type RecordDetailScreenProps,
} from "@/components/records/detail/record-detail-screen";
import { useParentActivityBadges } from "@/lib/records/use-parent-activities";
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
  const badges = useParentActivityBadges("Leads", props.recordId);
  const campaigns = useCampaignsCard("Leads", props.recordId);
  const buildRelatedLists = useCallback(
    () =>
      createLeadsRelatedLists(
        { ...badges, campaigns: campaigns.badge },
        { onAddCampaigns: campaigns.onAdd },
        t,
      ),
    [badges, campaigns.badge, campaigns.onAdd, t],
  );
  return (
    <>
      <RecordDetailScreen {...props} definition={localized} buildRelatedLists={buildRelatedLists} />
      {campaigns.dialog}
    </>
  );
}
