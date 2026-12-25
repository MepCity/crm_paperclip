"use client";

import dynamic from "next/dynamic";
import { ScreensOf } from "./module-pages";
import { type LatePage, orTryAgain } from "./page-definition";

type RecordPageProps = { orgSlug: string; recordId: string };

/** Record pages that are not the shared one, each fetched for its module only. */
const own: Readonly<Record<string, LatePage<RecordPageProps>>> = {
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

/** The record page of any module. */
export function RecordPage({ module, ...props }: RecordPageProps & { module: string }) {
  const Page = own[module];
  if (Page) return <Page {...props} />;
  return (
    <ScreensOf module={module}>
      <SharedRecordPage {...props} />
    </ScreensOf>
  );
}

/** Fetches the code of `RecordPage`. */
export function RecordPageAhead({ module }: { module: string }) {
  const Page = own[module] ?? SharedRecordPage;
  return <Page ahead />;
}
