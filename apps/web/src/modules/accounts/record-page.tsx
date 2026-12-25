"use client";

import { recordPage } from "../module-record-detail";
import { AccountRecordScreen } from "./account-record-screen";
import { accountsScreenDefinition } from "./definition";

export const AccountRecordPage = recordPage(AccountRecordScreen, accountsScreenDefinition);
