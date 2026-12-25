"use client";

import { DedupConflictRoute } from "@/components/records/deduplicate/dedup-conflict-route";
import { MergeDuplicatesScreen } from "@/components/records/merge/merge-duplicates-screen";
import { moduleListDefaultPath, moduleRecordPath } from "@/lib/crm-paths";
import { usePageDefinition } from "../page-definition";

const paths = { defaultList: moduleListDefaultPath, record: moduleRecordPath };

export function MergePage({ orgSlug, recordId }: { orgSlug: string; recordId: string }) {
  return (
    <MergeDuplicatesScreen
      orgSlug={orgSlug}
      recordId={recordId}
      definition={usePageDefinition()}
      paths={paths}
    />
  );
}

export function DeduplicatePage({ orgSlug }: { orgSlug: string }) {
  return <DedupConflictRoute orgSlug={orgSlug} definition={usePageDefinition()} />;
}
