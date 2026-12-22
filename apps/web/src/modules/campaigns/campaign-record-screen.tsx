"use client";

import { useMemo } from "react";
import {
  RecordDetailScreen,
  type RecordDetailScreenProps,
} from "@/components/records/detail/record-detail-screen";
import { translator } from "@/i18n/catalogs";
import { useUiLanguage } from "@/i18n/client-provider";
import {
  buildCampaignsRelatedListRail,
  createCampaignsRelatedLists,
} from "./campaigns-related-lists";

/** The shared record detail screen with the Campaigns related lists in the interface language. */
export function CampaignRecordScreen({ definition, ...props }: RecordDetailScreenProps) {
  const language = useUiLanguage();
  const localized = useMemo(() => {
    const t = translator(language);
    return {
      ...definition,
      detail: {
        ...definition.detail,
        relatedLists: createCampaignsRelatedLists({ t }),
        relatedListRail: buildCampaignsRelatedListRail(t),
      },
    };
  }, [definition, language]);
  return <RecordDetailScreen definition={localized} {...props} />;
}
