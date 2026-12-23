"use client";

import { isMadeModule } from "@crm/core/records/made-modules";
import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { useUiTranslations } from "@/i18n/client-provider";
import { fetchRecordApproval } from "./api";
import { PROCESS_MODULES } from "./modules";
import type { RecordApprovalStatus } from "./types";

export function recordApprovalKey(orgSlug: string, module: string, recordId: string) {
  return ["approvals", orgSlug, "record", module, recordId] as const;
}

/**
 * The open approval of a record (ADR 0018 §5), or null. Modules no process can watch send no
 * request; a failed request counts as "no approval" so the page never hides controls by mistake.
 */
export function useRecordApproval(
  orgSlug: string,
  module: string,
  recordId: string,
): RecordApprovalStatus | null {
  const enabled = (PROCESS_MODULES as readonly string[]).includes(module) || isMadeModule(module);
  const query = useQuery({
    queryKey: recordApprovalKey(orgSlug, module, recordId),
    queryFn: () => fetchRecordApproval(orgSlug, module, recordId),
    enabled,
    retry: false,
  });
  return enabled ? (query.data ?? null) : null;
}

/** The notice on top of a record page while an approval is pending: what and who decides. */
export function RecordApprovalNotice({ approval }: { approval: RecordApprovalStatus }) {
  const t = useUiTranslations();
  const names = approval.approvers.map((approver) => approver.name).join(", ");
  return (
    <div className="mb-3" data-testid="record-approval-notice">
      <Alert
        variant="warning"
        title={t("approvals.recordNotice.waiting", { process: approval.processName })}
      >
        <p>
          {names
            ? t("approvals.recordNotice.approvers", { names })
            : t("approvals.recordNotice.noApprovers")}
        </p>
        {approval.canEdit ? null : <p>{t("approvals.recordNotice.locked")}</p>}
      </Alert>
    </div>
  );
}
