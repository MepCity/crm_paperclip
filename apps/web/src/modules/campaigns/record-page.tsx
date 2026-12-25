"use client";

import { recordPage } from "../module-record-detail";
import { CampaignRecordScreen } from "./campaign-record-screen";
import { campaignsScreenDefinition } from "./definition";

export const CampaignRecordPage = recordPage(CampaignRecordScreen, campaignsScreenDefinition);
