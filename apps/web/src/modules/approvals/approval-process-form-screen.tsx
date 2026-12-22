"use client";

import { ProcessFormScreen } from "./process-form";

export function ApprovalProcessFormScreen({
  orgSlug,
  processId,
}: {
  orgSlug: string;
  processId?: string;
}) {
  return <ProcessFormScreen orgSlug={orgSlug} kind="approval" processId={processId} />;
}
