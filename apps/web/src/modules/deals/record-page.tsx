"use client";

import { recordPage } from "../module-record-detail";
import { DealRecordScreen } from "./deal-record-screen";
import { dealsScreenDefinition } from "./definition";

export const DealRecordPage = recordPage(DealRecordScreen, dealsScreenDefinition);
