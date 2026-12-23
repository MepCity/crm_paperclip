"use client";

import { type PermitReason, THRESHOLD_MODULES } from "@crm/core/records/thresholds";
import { useQuery } from "@tanstack/react-query";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";

interface Permit {
  allow: boolean;
  reason: PermitReason;
  remaining_allow_count: number | null;
}

/**
 * Says that a person chosen by hand is at the assignment threshold. It never stops the change:
 * only assignment rules keep to the thresholds.
 */
export function OwnerThresholdNotice({
  module,
  ownerId,
  currentOwnerId,
  recordId,
  count = 1,
  users,
}: {
  module: string;
  ownerId: string | null;
  /** Whom the record belongs to now; leaving it there gives nobody a new record. */
  currentOwnerId?: string | null;
  recordId?: string;
  /** Records that would change hands together. */
  count?: number;
  users?: readonly { id: string; name: string }[];
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const orgSlug = useOrgSlug();
  const asked =
    Boolean(ownerId) &&
    ownerId !== currentOwnerId &&
    THRESHOLD_MODULES.some((name) => name === module);
  const path = `/crm/v2.1/${module}${recordId ? `/${recordId}` : ""}/actions/permit_threshold`;
  const { data } = useQuery({
    queryKey: [...apiKeys.module(orgSlug, module), "permit", ownerId, recordId ?? null],
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, `${path}?${new URLSearchParams({ owner_id: ownerId ?? "" })}`, {
          background: true,
        })) as { permit_threshold: Permit }
      ).permit_threshold,
    enabled: asked,
    retry: false,
    staleTime: 0,
  });
  if (!asked || !data) return null;
  const remaining = data.remaining_allow_count;
  if (data.allow && (remaining === null || remaining >= count)) return null;
  const names = {
    name: users?.find(({ id }) => id === ownerId)?.name ?? "",
    module: display.getModulePlural(module),
  };
  return (
    <p role="status" className="mt-1 text-sm text-text-muted" data-owner-threshold>
      {data.allow
        ? t("thresholds.warningMany", { ...names, remaining: remaining ?? 0 })
        : t("thresholds.warning", names)}
    </p>
  );
}
