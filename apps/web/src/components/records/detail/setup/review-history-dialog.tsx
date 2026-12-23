"use client";

import type { RecordApprovalAction } from "@crm/core/approvals/record-actions";
import { formatDateTime } from "@crm/core/format";
import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { useFormat } from "@/lib/format-context";
import { approvalComment } from "@/modules/approvals/comment";

/** Every step the review processes took with one record, newest first. */
export function ReviewHistoryDialog({
  orgSlug,
  module,
  recordId,
  onClose,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const query = useQuery({
    queryKey: ["approvals", orgSlug, "reviewHistory", module, recordId],
    queryFn: async () =>
      (
        (await apiFetch(
          orgSlug,
          `/crm/v2.1/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/review_history`,
        )) as { review_history: readonly RecordApprovalAction[] }
      ).review_history,
    gcTime: 0,
  });
  return (
    <TopAlignedModal
      isOpen
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby="review-history-title"
      panelStyle={{ width: "min(640px, 95vw)" }}
    >
      <div className="space-y-4 p-6 text-left">
        <h2 id="review-history-title" className="text-xl font-semibold text-text">
          {t("records.chrome.reviewHistory")}
        </h2>
        {query.isError ? (
          <Alert variant="danger">{t("recordTools.page.reviewFailed")}</Alert>
        ) : !query.data ? (
          <Spinner label={t("common.loading")} />
        ) : query.data.length === 0 ? (
          <p className="py-6 text-center text-md text-text-muted">
            {t("recordTools.page.reviewEmpty")}
          </p>
        ) : (
          <ol className="max-h-[60vh] divide-y divide-border overflow-auto">
            {query.data.map((step) => (
              <li key={step.id} className="py-3 text-md">
                <p className="font-semibold text-text">
                  {t(`recordUi.history.review.${step.action}`, {
                    process: step.processName,
                    target: step.targetName ?? "",
                  })}
                </p>
                {step.comment ? (
                  <p className="text-text">{approvalComment(step.comment, t)}</p>
                ) : null}
                <p className="text-sm text-text-muted">
                  {step.actor ? `${step.actor.name} · ` : ""}
                  <time dateTime={step.actedAt}>{formatDateTime(step.actedAt, format)}</time>
                </p>
              </li>
            ))}
          </ol>
        )}
        <div className="flex justify-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
