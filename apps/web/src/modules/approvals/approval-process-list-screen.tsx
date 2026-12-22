"use client";

import { ProcessListScreen } from "./process-list";

export function ApprovalProcessListScreen({ orgSlug }: { orgSlug: string }) {
  return <ProcessListScreen orgSlug={orgSlug} kind="approval" />;
}
