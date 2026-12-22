"use client";

import { ProcessListScreen } from "./process-list";

export function ReviewProcessListScreen({ orgSlug }: { orgSlug: string }) {
  return <ProcessListScreen orgSlug={orgSlug} kind="review" />;
}
