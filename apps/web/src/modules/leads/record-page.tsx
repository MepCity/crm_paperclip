"use client";

import { recordPage } from "../module-record-detail";
import { leadsScreenDefinition } from "./definition";
import { LeadRecordScreen } from "./lead-record-screen";

export const LeadRecordPage = recordPage(LeadRecordScreen, leadsScreenDefinition);
