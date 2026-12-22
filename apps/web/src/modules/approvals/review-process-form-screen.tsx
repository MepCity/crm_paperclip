"use client";

import { ProcessFormScreen } from "./process-form";

export function ReviewProcessFormScreen({
  orgSlug,
  processId,
}: {
  orgSlug: string;
  processId?: string;
}) {
  return <ProcessFormScreen orgSlug={orgSlug} kind="review" processId={processId} />;
}
