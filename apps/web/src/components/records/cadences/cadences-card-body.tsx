"use client";

import { formatDateTime } from "@crm/core/format";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import { useOrgSlug } from "@/lib/api/client/provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import {
  fetchRecordCadences,
  pauseEnrollment,
  resumeEnrollment,
  unenrollRecord,
} from "@/modules/cadences/api";
import { reasonLabel } from "@/modules/cadences/reason-label";
import type { RecordCadenceEnrollmentItem } from "@/modules/cadences/types";

export interface CadencesCardBodyProps {
  module: string;
  recordId: string;
}

type StepProgress = NonNullable<RecordCadenceEnrollmentItem["steps"]>[number];

/** What each step did: an email without a mail account reads "not sent", never "done". */
function CadenceStepHistory({
  item,
  orgSlug,
}: {
  item: RecordCadenceEnrollmentItem;
  orgSlug: string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  function status({ run, stepId, kind }: StepProgress): string | null {
    if (!run) {
      if (item.status !== "active" || stepId !== item.nextStepId || !item.nextDueAt)
        return item.status === "active" || item.status === "paused"
          ? t("modules.cadences.recordRelated.stepWaiting")
          : null;
      return t("modules.cadences.recordRelated.stepNext", {
        date: formatDateTime(item.nextDueAt, format),
      });
    }
    const outcome =
      run.outcome === "completed"
        ? t("modules.cadences.recordRelated.stepDone")
        : run.outcome === "failed"
          ? t("modules.cadences.recordRelated.stepFailed")
          : kind === "email"
            ? t("modules.cadences.recordRelated.stepEmailNotSent")
            : t("modules.cadences.recordRelated.stepSkipped");
    return [
      outcome,
      run.outcomeReason && run.outcome !== "completed" ? reasonLabel(run.outcomeReason, t) : null,
      formatDateTime(run.executedAt, format),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const kinds = {
    email: t("modules.cadences.editor.stepEmail"),
    task: t("modules.cadences.editor.stepTask"),
    call: t("modules.cadences.editor.stepCall"),
  };
  return (
    <ol
      className="mt-1 flex flex-col gap-0.5 font-normal text-muted-foreground"
      aria-label={t("modules.cadences.recordRelated.steps")}
      data-testid={`cadence-steps-${item.id}`}
    >
      {item.steps?.map((step, index) => (
        <li key={step.stepId}>
          {index + 1}. {kinds[step.kind]}: {step.name}
          {status(step) ? ` — ${status(step)}` : ""}
          {step.run?.createdModule && step.run.createdRecordId ? (
            <>
              {" "}
              <Link
                href={moduleRecordPath(orgSlug, step.run.createdModule, step.run.createdRecordId)}
                className="text-primary hover:underline"
              >
                {step.run.createdModule === "Calls"
                  ? t("modules.cadences.recordRelated.openCall")
                  : t("modules.cadences.recordRelated.openTask")}
              </Link>
            </>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export const CADENCES_RELATED_TITLE = "Cadences";
export const CADENCE_ENROLL_LABEL = "Enroll";

export function isCadenceSupported(module: string): boolean {
  return module === "Leads" || module === "Contacts" || module === "Accounts" || module === "Deals";
}

export function CadencesCardBody({ module, recordId }: CadencesCardBodyProps) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const orgFormat = useFormat();
  const permissions = usePermissions();
  const queryClient = useQueryClient();

  const isSupported = isCadenceSupported(module);
  const canManage = permissions
    ? (permissions.modules[module]?.enrollCadence ?? true) ||
      (permissions.features.cadences?.manage ?? false)
    : true;

  const queryKey = ["record-cadences", orgSlug, module, recordId];

  const {
    data: enrollments = [],
    isSuccess,
    isLoading,
    error,
  } = useQuery<RecordCadenceEnrollmentItem[]>({
    queryKey,
    queryFn: () => fetchRecordCadences(orgSlug, module, recordId),
    enabled: isSupported && Boolean(recordId) && Boolean(orgSlug),
  });

  useReportRelatedCount(isSuccess ? enrollments.length : undefined, Boolean(error));

  const pauseMutation = useMutation({
    mutationFn: (enrollmentId: string) => pauseEnrollment(orgSlug, enrollmentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: (enrollmentId: string) => resumeEnrollment(orgSlug, enrollmentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const unenrollMutation = useMutation({
    mutationFn: (enrollmentId: string) => unenrollRecord(orgSlug, enrollmentId, "manual_unenroll"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });

  if (!isSupported) {
    return null;
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-6" data-testid="cadences-related-loading">
        <Spinner className="size-5 text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-4 text-xs text-destructive" data-testid="cadences-related-error">
        {error instanceof Error ? error.message : t("recordUi.cards.cadencesFailed")}
      </div>
    );
  }

  if (enrollments.length === 0) {
    return (
      <div
        data-testid="cadences-related-empty"
        data-part="empty"
        className="py-6 text-left text-sm text-muted-foreground"
      >
        {t("modules.cadences.recordRelated.noRecords")}
      </div>
    );
  }

  const statusLabels: Record<string, string> = {
    active: t("modules.cadences.list.statusActive") || "Active",
    paused: t("modules.cadences.reports.paused") || "Paused",
    completed: t("modules.cadences.reports.completed") || "Completed",
    exited: t("modules.cadences.reports.exited") || "Exited",
    stopped: t("modules.cadences.reports.stopped") || "Stopped",
  };

  return (
    <div className="overflow-x-auto py-1" data-testid="cadences-related-table">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th className="pb-2 font-semibold">{t("modules.cadences.recordRelated.columnName")}</th>
            <th className="pb-2 font-semibold">
              {t("modules.cadences.recordRelated.columnStartDate")}
            </th>
            <th className="pb-2 font-semibold">
              {t("modules.cadences.recordRelated.columnStatus")}
            </th>
            <th className="pb-2 font-semibold text-right">
              <span className="sr-only">{t("records.links.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {enrollments.map((item) => (
            <tr
              key={item.id}
              className="hover:bg-muted/10 transition-colors"
              data-testid={`cadence-enrollment-row-${item.id}`}
            >
              <td className="py-2.5 font-semibold text-foreground">
                <Link
                  href={`/crm/${orgSlug}/settings/cadences/${item.cadenceId}`}
                  className="text-primary hover:underline"
                >
                  {item.cadenceName}
                </Link>
                <CadenceStepHistory item={item} orgSlug={orgSlug} />
              </td>
              <td className="py-2.5 font-mono text-muted-foreground">
                {formatDateTime(item.recordStartDate, orgFormat)}
              </td>
              <td className="py-2.5">
                <Badge
                  variant={
                    item.status === "active"
                      ? "success"
                      : item.status === "paused"
                        ? "neutral"
                        : item.status === "exited"
                          ? "danger"
                          : "neutral"
                  }
                >
                  {statusLabels[item.status] ?? item.status}
                  {(item.status === "exited" || item.status === "stopped") && item.reason
                    ? ` (${reasonLabel(item.reason, t)})`
                    : ""}
                </Badge>
              </td>
              <td className="py-2.5 text-right">
                {canManage && (
                  <div className="flex items-center justify-end gap-1.5">
                    {item.status === "active" && (
                      <Button
                        variant="secondary"
                        size="compact"
                        onPress={() => pauseMutation.mutate(item.id)}
                        isDisabled={pauseMutation.isPending}
                        data-testid={`cadence-pause-${item.id}`}
                      >
                        {t("modules.cadences.recordRelated.actionPause")}
                      </Button>
                    )}
                    {item.status === "paused" && (
                      <Button
                        variant="secondary"
                        size="compact"
                        onPress={() => resumeMutation.mutate(item.id)}
                        isDisabled={resumeMutation.isPending}
                        data-testid={`cadence-resume-${item.id}`}
                      >
                        {t("modules.cadences.recordRelated.actionResume")}
                      </Button>
                    )}
                    {(item.status === "active" || item.status === "paused") && (
                      <Button
                        variant="secondary"
                        size="compact"
                        onPress={() => unenrollMutation.mutate(item.id)}
                        isDisabled={unenrollMutation.isPending}
                        className="text-destructive hover:bg-destructive/10"
                        data-testid={`cadence-unenroll-${item.id}`}
                      >
                        {t("modules.cadences.recordRelated.actionUnenroll")}
                      </Button>
                    )}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
