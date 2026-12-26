"use client";

import { isMadeModule } from "@crm/core/records/made-modules";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
  orgSlug: string | null,
  module: string,
  recordId: string | undefined,
): RecordApprovalStatus | null {
  const enabled = Boolean(
    orgSlug &&
      recordId &&
      ((PROCESS_MODULES as readonly string[]).includes(module) || isMadeModule(module)),
  );
  const query = useQuery({
    queryKey: recordApprovalKey(orgSlug ?? "", module, recordId ?? ""),
    queryFn: () => fetchRecordApproval(orgSlug ?? "", module, recordId ?? ""),
    enabled,
    retry: false,
  });
  return enabled ? (query.data ?? null) : null;
}

/** The notice on top of a record page while an approval is pending: what and who decides. */
export function RecordApprovalNotice({
  approval,
  resubmit,
}: {
  approval: RecordApprovalStatus;
  resubmit?: () => Promise<void>;
}) {
  const t = useUiTranslations();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const rejected = approval.status === "rejected";
  const names = approval.approvers.map((approver) => approver.name).join(", ");
  return (
    <div className="mb-3" data-testid="record-approval-notice">
      <Alert
        variant="warning"
        title={t(rejected ? "approvals.rules.rejectedRecord" : "approvals.recordNotice.waiting", {
          process: approval.processName,
        })}
      >
        {approval.rulePosition && (
          <p>{t("approvals.rules.number", { count: approval.rulePosition })}</p>
        )}
        {!rejected && !approval.stages?.length && (
          <p>
            {names
              ? t("approvals.recordNotice.approvers", { names })
              : t("approvals.recordNotice.noApprovers")}
          </p>
        )}
        {approval.stages?.map((stage) => (
          <p key={stage.step}>
            {stage.name} —{" "}
            {stage.approvers.length
              ? stage.approvers.map(({ name }) => name).join(", ")
              : t("approvals.recordNotice.noApprovers")}
          </p>
        ))}
        {approval.canEdit ? null : (
          <p>
            {t(
              rejected
                ? "approvals.rules.rejectedLocked"
                : approval.stages
                  ? "approvals.rules.pendingLocked"
                  : "approvals.recordNotice.locked",
            )}
          </p>
        )}
        {approval.canResubmit && resubmit && (
          <Button
            variant="secondary"
            size="compact"
            isDisabled={busy}
            onPress={async () => {
              setBusy(true);
              setFailed(false);
              try {
                await resubmit();
              } catch {
                setFailed(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("approvals.rules.resubmit")}
          </Button>
        )}
        {failed && <p role="alert">{t("approvals.rules.resubmitFailed")}</p>}
      </Alert>
    </div>
  );
}
