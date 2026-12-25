"use client";

import { useRouter } from "next/navigation";
import { DraftsPage as Drafts } from "@/components/records/drafts/drafts-page";
import { SubmissionsPage as Submissions } from "@/components/records/submissions/submissions-page";
import { ManageTagsClient } from "@/components/records/tags/manage-tags-client";
import { moduleListDefaultPath } from "@/lib/crm-paths";
import type { WizardDraftItem } from "@/server/wizard-drafts";
import { usePageDefinition } from "../page-definition";
import { WizardDrafts } from "../wizards/wizard-drafts";

export function TagsPage({ orgSlug }: { orgSlug: string }) {
  const { apiName, pluralLabel, tab } = usePageDefinition();
  const router = useRouter();
  return (
    <ManageTagsClient
      key={`${orgSlug}:${apiName}`}
      orgSlug={orgSlug}
      module={apiName}
      moduleName={pluralLabel}
      onBack={() => router.push(moduleListDefaultPath(orgSlug, tab))}
    />
  );
}

export function DraftsPage({
  orgSlug,
  drafts,
}: {
  orgSlug: string;
  drafts?: readonly WizardDraftItem[];
}) {
  const { apiName, tab } = usePageDefinition();
  const router = useRouter();
  return (
    <Drafts onBack={() => router.push(moduleListDefaultPath(orgSlug, tab))}>
      {drafts && <WizardDrafts orgSlug={orgSlug} tab={tab} module={apiName} drafts={drafts} />}
    </Drafts>
  );
}

export function SubmissionsPage({ orgSlug }: { orgSlug: string }) {
  const { apiName, pluralLabel, tab } = usePageDefinition();
  return (
    <Submissions
      module={apiName}
      pluralLabel={pluralLabel}
      listHref={moduleListDefaultPath(orgSlug, tab)}
    />
  );
}
