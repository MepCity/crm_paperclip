"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { ScreensOf } from "./module-pages";
import { orTryAgain } from "./page-definition";

/** Record pages that are not the shared one, each fetched for its module only. */
const own: Readonly<Record<string, ComponentType<{ orgSlug: string; recordId: string }>>> = {
  Leads: dynamic(() =>
    orTryAgain(() => import("./leads/record-page").then((code) => code.LeadRecordPage)),
  ),
  Contacts: dynamic(() =>
    orTryAgain(() => import("./contacts/record-page").then((code) => code.ContactRecordPage)),
  ),
  Accounts: dynamic(() =>
    orTryAgain(() => import("./accounts/record-page").then((code) => code.AccountRecordPage)),
  ),
  Deals: dynamic(() =>
    orTryAgain(() => import("./deals/record-page").then((code) => code.DealRecordPage)),
  ),
  Campaigns: dynamic(() =>
    orTryAgain(() => import("./campaigns/record-page").then((code) => code.CampaignRecordPage)),
  ),
};

const SharedRecordPage = dynamic(() =>
  orTryAgain(() => import("./module-record-detail").then((code) => code.SharedRecordPage)),
);

/** The same files once more, to fetch them before a record is opened. */
const ownCode: Readonly<Record<string, () => Promise<unknown>>> = {
  Leads: () => import("./leads/record-page"),
  Contacts: () => import("./contacts/record-page"),
  Accounts: () => import("./accounts/record-page"),
  Deals: () => import("./deals/record-page"),
  Campaigns: () => import("./campaigns/record-page"),
};
export const fetchRecordPage = (module: string): Promise<unknown> =>
  ownCode[module]?.() ?? import("./module-record-detail");

/** The record page of any module. */
export function RecordPage({
  module,
  ...props
}: {
  module: string;
  orgSlug: string;
  recordId: string;
}) {
  const Page = own[module];
  if (Page) return <Page {...props} />;
  return (
    <ScreensOf module={module}>
      <SharedRecordPage {...props} />
    </ScreensOf>
  );
}
