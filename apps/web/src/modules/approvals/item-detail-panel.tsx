"use client";

import type { NamedReason } from "@crm/core/approvals/reasons";
import { type FormatOptions, formatDateTime } from "@crm/core/format";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { useEffect, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { EMPTY_FIELD_DISPLAY, formatFieldValue } from "@/components/records/field-format";
import {
  SelectUserDialog,
  type SelectUserRecord,
} from "@/components/records/form/select-user-dialog";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { TextArea } from "@/components/ui/text-area";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModule, useUserNames, useUsers } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { moduleEntry } from "@/modules/directory";
import { decideApprovalAction, fetchApprovalDetail } from "./api";
import { approvalComment } from "./comment";
import { errorText } from "./error-text";
import { useReasonName } from "./reason-name";
import type { ApprovalDetail, ApproverState, RequestStatus } from "./types";

const OPEN_STATUSES = new Set<RequestStatus>([
  "pending",
  "waiting_review",
  "in_review",
  "waiting_rereview",
]);
const recordTab = (module: string) => moduleEntry(module)?.tab ?? module;

interface ItemDetailPanelProps {
  orgSlug: string;
  approvalId: string;
  onClose: () => void;
  onDecided: () => void;
}

const statusClasses: Record<RequestStatus, string> = {
  pending: "bg-amber-100 text-amber-800 border-amber-300",
  approved: "bg-emerald-100 text-emerald-800 border-emerald-300",
  rejected: "bg-rose-100 text-rose-800 border-rose-300",
  recalled: "bg-zinc-100 text-zinc-800 border-zinc-300",
  waiting_review: "bg-blue-100 text-blue-800 border-blue-300",
  in_review: "bg-indigo-100 text-indigo-800 border-indigo-300",
  waiting_rereview: "bg-amber-100 text-amber-800 border-amber-300",
};
const approverClasses: Record<ApproverState, string> = {
  pending: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-rose-100 text-rose-800",
  delegated: "bg-purple-100 text-purple-800",
  skipped: "bg-zinc-100 text-zinc-800",
};

/** The card fields the approver may see, in the module's own labels and formats. */
function RecordFields({ record }: { record: NonNullable<ApprovalDetail["record"]> }) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const owners = useUserNames();
  // An approver without access to the module has no metadata: names and plain values remain.
  const { data: module } = useModule(record.module);
  const entries = Object.entries(record.fields);
  if (entries.length === 0) return null;
  return (
    <div className="mt-3 border-t border-border/50 pt-3">
      <span className="mb-2 block text-xs font-semibold text-text-muted">
        {t("approvals.detail.fields")}
      </span>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        {entries.map(([name, value]) => {
          const field = module?.fields.find((candidate) => candidate.apiName === name);
          return (
            <div key={name} className="min-w-0">
              <dt className="text-text-muted">
                {field ? display.getFieldLabel(record.module, field) : name.replaceAll("_", " ")}
              </dt>
              <dd className="truncate font-semibold text-text">
                {fieldText(
                  field,
                  value as FieldValue,
                  owners,
                  recordFormat(format, record.fields as Record<string, FieldValue>),
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function fieldText(
  field: FieldDefinition | undefined,
  value: FieldValue,
  owners: Readonly<Record<string, string>>,
  format: FormatOptions,
): string {
  if (value === null || value === undefined || value === "") return EMPTY_FIELD_DISPLAY;
  if (field) {
    const shown = formatFieldValue(field, value, owners, format);
    if (shown.kind === "empty") return EMPTY_FIELD_DISPLAY;
    if (shown.kind === "link") return shown.link.text;
    return shown.kind === "audit" ? shown.name : shown.text;
  }
  if (typeof value === "string") return owners[value] ?? value;
  if (typeof value === "object" && "name" in value) return String(value.name);
  return typeof value === "object" ? EMPTY_FIELD_DISPLAY : String(value);
}

/** Names of fields, in the module's own words where the reader may see them. */
function useFieldNames(module: string) {
  const display = useMetadataDisplayAdapter();
  const { data } = useModule(module);
  return (name: string) => {
    const field = data?.fields.find((candidate) => candidate.apiName === name);
    return field ? display.getFieldLabel(module, field) : name.replaceAll("_", " ");
  };
}

/** What else a reviewer can say about a record that is sent back. */
function RejectDetails({
  detail,
  fields,
  onFields,
  reasons,
  onReasons,
}: {
  detail: ApprovalDetail;
  fields: readonly string[];
  onFields: (next: string[]) => void;
  reasons: readonly string[];
  onReasons: (next: string[]) => void;
}) {
  const t = useUiTranslations();
  const nameOf = useFieldNames(detail.request.module);
  const reasonName = useReasonName();
  const offered = detail.rejectReasons ?? [];
  const names = Object.keys(detail.record?.fields ?? {});
  const box = (
    id: string,
    label: string,
    chosen: readonly string[],
    onChange: (next: string[]) => void,
  ) => (
    <label key={id} className="flex items-center gap-2 text-sm text-text">
      <input
        type="checkbox"
        checked={chosen.includes(id)}
        onChange={() =>
          onChange(chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id])
        }
      />
      {label}
    </label>
  );
  return (
    <>
      {names.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="pb-1 text-sm font-semibold text-text">
            {t("approvals.detail.rejectFields")}
          </legend>
          {names.map((name) => box(name, nameOf(name), fields, onFields))}
        </fieldset>
      )}
      {offered.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="pb-1 text-sm font-semibold text-text">
            {t("approvals.detail.rejectReasons")}
          </legend>
          {offered.map((reason) => box(reason.id, reasonName(reason), reasons, onReasons))}
        </fieldset>
      )}
    </>
  );
}

/** The same as one line of the history. */
function RejectedWith({
  module,
  fields = [],
  reasons = [],
}: {
  module: string;
  fields?: readonly string[] | undefined;
  reasons?: readonly NamedReason[] | undefined;
}) {
  const t = useUiTranslations();
  const nameOf = useFieldNames(module);
  const reasonName = useReasonName();
  return (
    <>
      {fields.length > 0 && (
        <p className="text-text">
          {t("approvals.detail.rejectedFields", { fields: fields.map(nameOf).join(", ") })}
        </p>
      )}
      {reasons.length > 0 && (
        <p className="text-text">
          {t("approvals.detail.reasonList", {
            reasons: reasons.map(reasonName).join(", "),
          })}
        </p>
      )}
    </>
  );
}

export function ItemDetailPanel({ orgSlug, approvalId, onClose, onDecided }: ItemDetailPanelProps) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const [detail, setDetail] = useState<ApprovalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Decision dialogs state
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [approveComment, setApproveComment] = useState("");
  const [chosenStage, setChosenStage] = useState<number>();
  const [returnTo, setReturnTo] = useState(0);
  const stages = detail?.decisionStages ?? [];
  const stage = chosenStage && stages.includes(chosenStage) ? chosenStage : stages[0];
  const stageInput =
    stage && detail?.revision !== undefined ? { step: stage, revision: detail.revision } : {};

  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectComment, setRejectComment] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejectedFields, setRejectedFields] = useState<string[]>([]);
  const [reasons, setReasons] = useState<string[]>([]);

  const [delegateDialogOpen, setDelegateDialogOpen] = useState(false);
  const [recallConfirmOpen, setRecallConfirmOpen] = useState(false);

  const { data: users = [] } = useUsers();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` only words the failure.
  useEffect(() => {
    // Clicking through rows quickly must not show an earlier row's answer.
    let current = true;
    setDetail(null);
    setChosenStage(undefined);
    setLoading(true);
    setError(null);
    fetchApprovalDetail(orgSlug, approvalId)
      .then((result) => current && setDetail(result))
      .catch((err) => current && setError(errorText(err, t("approvals.loadError"))))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [orgSlug, approvalId]);

  const handleApprove = async () => {
    try {
      setSubmitting(true);
      await decideApprovalAction(orgSlug, approvalId, "approve", {
        ...stageInput,
        comment: approveComment.trim() || undefined,
      });
      setApproveDialogOpen(false);
      setApproveComment("");
      onDecided();
    } catch (err) {
      // The panel shows the reason; an open dialog would hide it.
      setApproveDialogOpen(false);
      setError(errorText(err, t("approvals.saveError")));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    const trimmed = rejectComment.trim();
    if (!trimmed) {
      setRejectError(t("approvals.detail.rejectRequired"));
      return;
    }
    try {
      setSubmitting(true);
      setRejectError(null);
      await decideApprovalAction(orgSlug, approvalId, "reject", {
        ...stageInput,
        ...(detail?.rejectionScope === "choose" ? { returnTo } : {}),
        comment: trimmed,
        ...(rejectedFields.length ? { rejectedFields } : {}),
        ...(reasons.length ? { reasons } : {}),
      });
      setRejectDialogOpen(false);
      setRejectComment("");
      onDecided();
    } catch (err) {
      setRejectError(errorText(err, t("approvals.saveError")));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelegate = async (targetUserId: string) => {
    try {
      setSubmitting(true);
      await decideApprovalAction(orgSlug, approvalId, "delegate", { ...stageInput, targetUserId });
      setDelegateDialogOpen(false);
      onDecided();
    } catch (err) {
      // The panel shows the reason; an open dialog would hide it.
      setDelegateDialogOpen(false);
      setError(errorText(err, t("approvals.saveError")));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecall = async () => {
    try {
      setSubmitting(true);
      await decideApprovalAction(orgSlug, approvalId, "recall", {});
      setRecallConfirmOpen(false);
      onDecided();
    } catch (err) {
      // The panel shows the reason; an open dialog would hide it.
      setRecallConfirmOpen(false);
      setError(errorText(err, t("approvals.saveError")));
    } finally {
      setSubmitting(false);
    }
  };

  const mappedUsers: SelectUserRecord[] = users.map((u) => ({
    id: u.userId,
    name: u.name,
    email: u.email ?? "",
  }));

  return (
    <>
      <section
        className="fixed inset-y-0 right-0 z-40 flex w-full max-w-xl flex-col bg-surface shadow-2xl border-l border-border"
        data-testid="item-detail-panel"
        aria-label={t("approvals.detail.title")}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold text-text">
              {detail
                ? detail.request.recordLabel || detail.request.processName
                : t("approvals.detail.title")}
            </h2>
            {detail && (
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusClasses[detail.request.status]}`}
              >
                {t(`approvals.status.${detail.request.status}`)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("approvals.close")}
            className="rounded-md p-1.5 text-text-muted hover:bg-surface-secondary hover:text-text transition-colors"
          >
            <Icons.close className="size-5" />
          </button>
        </div>

        {/* Content body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && (
            <div className="flex items-center justify-center py-12 text-text-muted">
              <Icons.spinner className="size-6 animate-spin mr-2" />
              <span>{t("approvals.loading")}</span>
            </div>
          )}

          {error && (
            <div className="rounded-md border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
              {error}
            </div>
          )}

          {detail && (
            <>
              {/* Record Summary Card */}
              <div className="rounded-lg border border-border bg-surface-secondary/40 p-4 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                    {display.getModuleSingular(detail.request.module)}
                  </span>
                  {detail.record ? (
                    <Link
                      href={`/crm/${orgSlug}/tab/${encodeURIComponent(recordTab(detail.request.module))}/${encodeURIComponent(detail.request.recordId)}`}
                      className="text-sm font-semibold text-primary hover:underline"
                    >
                      {t("approvals.detail.openRecord")}
                    </Link>
                  ) : (
                    <span className="text-sm text-text-muted">{t("approvals.detail.deleted")}</span>
                  )}
                </div>
                <div className="text-base font-semibold text-text">
                  {detail.record?.label || detail.request.recordLabel}
                </div>
                <div className="grid grid-cols-2 gap-2 text-sm pt-2 border-t border-border/50">
                  <div>
                    <span className="text-xs text-text-muted block">
                      {t("approvals.columns.submittedBy")}
                    </span>
                    <span className="font-semibold text-text">{detail.request.submitter.name}</span>
                  </div>
                  <div>
                    <span className="text-xs text-text-muted block">
                      {t("approvals.columns.submittedAt")}
                    </span>
                    <span className="font-semibold text-text">
                      {formatDateTime(detail.request.submittedAt, format)}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-text-muted block">
                      {t("approvals.detail.process")}
                    </span>
                    <span className="font-semibold text-text">{detail.request.processName}</span>
                    {detail.request.rulePosition && (
                      <p>{t("approvals.rules.number", { count: detail.request.rulePosition })}</p>
                    )}
                  </div>
                  <div>
                    <span className="text-xs text-text-muted block">
                      {t("approvals.detail.currentStep")}
                    </span>
                    <span className="font-semibold text-text">
                      {detail.request.openStages?.length
                        ? detail.request.openStages.map(({ name }) => name).join(", ") || "—"
                        : t("approvals.detail.stepOf", {
                            step: detail.request.step,
                            count: detail.request.stepCount,
                            name: detail.request.stepName,
                          })}
                    </span>
                  </div>
                </div>

                {detail.record && <RecordFields record={detail.record} />}
              </div>

              {/* Step Progress Card */}
              <div className="rounded-lg border border-border p-4 space-y-4">
                <h3 className="text-sm font-semibold text-text">{t("approvals.detail.steps")}</h3>
                <div className="space-y-4">
                  {detail.steps.map((st) => {
                    const isCurrent = st.status
                      ? st.status === "waiting"
                      : st.step === detail.request.step && OPEN_STATUSES.has(detail.request.status);
                    const isPast = st.status
                      ? st.status === "approved"
                      : st.step < detail.request.step || detail.request.status === "approved";
                    return (
                      <div
                        key={st.step}
                        className={`rounded-md border p-3 ${
                          isCurrent
                            ? "border-primary/50 bg-primary/5"
                            : isPast
                              ? "border-border bg-surface-secondary/20"
                              : "border-border/60 bg-surface"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`flex size-6 items-center justify-center rounded-full text-xs font-bold ${
                                isCurrent
                                  ? "bg-primary text-primary-text"
                                  : isPast
                                    ? "bg-emerald-600 text-success-text"
                                    : "bg-surface-secondary text-text-muted border border-border"
                              }`}
                            >
                              {isPast ? <Icons.check className="size-3.5" /> : st.step}
                            </span>
                            <span className="font-semibold text-sm text-text">{st.name}</span>
                          </div>
                          <span className="text-xs text-text-muted">
                            {st.rule === "any"
                              ? t("approvals.detail.ruleAny")
                              : t("approvals.detail.ruleAll")}
                          </span>
                        </div>

                        {/* Approvers list */}
                        <div className="mt-2 space-y-1.5 pl-8">
                          {isCurrent && st.approvers.length === 0 && (
                            <p className="text-xs text-text-muted">
                              {t("approvals.detail.noApprovers")}
                            </p>
                          )}
                          {st.approvers.map((appr) => (
                            <div
                              key={appr.id}
                              className="flex items-center justify-between text-xs"
                            >
                              <span className="text-text font-semibold">{appr.name}</span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-semibold ${approverClasses[appr.state]}`}
                              >
                                {t(`approvals.approverState.${appr.state}`)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* History Timeline */}
              <div className="rounded-lg border border-border p-4 space-y-3">
                <h3 className="text-sm font-semibold text-text">{t("approvals.detail.history")}</h3>
                {detail.actions.length === 0 ? (
                  <p className="text-xs text-text-muted">{t("approvals.detail.noHistory")}</p>
                ) : (
                  <div className="space-y-3 border-l-2 border-border pl-4 ml-2">
                    {detail.actions.map((act) => {
                      return (
                        <div key={act.id} className="relative text-xs space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-text">
                              {t(`approvals.action.${act.action}`)}
                              {detail.request.rulePosition && act.action !== "submitted" && (
                                <> — {detail.steps.find(({ step }) => step === act.step)?.name}</>
                              )}
                            </span>
                            <span className="text-text-muted">
                              — {act.actor?.name ?? t("approvals.system")}
                            </span>
                            <span className="text-text-muted/70">
                              {formatDateTime(act.actedAt, format)}
                            </span>
                          </div>
                          {act.target && (
                            <p className="text-text-muted">
                              {t("approvals.detail.target", { name: act.target.name })}
                            </p>
                          )}
                          <RejectedWith
                            module={detail.request.module}
                            fields={act.rejectedFields}
                            reasons={act.reasons}
                          />
                          {act.comment && (
                            <p className="rounded bg-surface-secondary/70 p-2 text-text italic">
                              "{approvalComment(act.comment, t)}"
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer actions */}
        {detail && (detail.permissions.canDecide || detail.permissions.canRecall) && (
          <div className="border-t border-border bg-surface p-4 flex items-center justify-end gap-3">
            {detail.permissions.canRecall && (
              <Button
                variant="secondary"
                onPress={() => setRecallConfirmOpen(true)}
                isDisabled={submitting}
              >
                {t("approvals.detail.recall")}
              </Button>
            )}
            {detail.permissions.canDecide && (
              <>
                {stages.length > 1 && (
                  <label className="text-sm">
                    {t("approvals.rules.decisionStage")}
                    <select
                      className={`${controlClass} block`}
                      value={stage}
                      onChange={(event) => setChosenStage(Number(event.target.value))}
                    >
                      {detail.steps
                        .filter(({ step }) => stages.includes(step))
                        .map(({ step, name }) => (
                          <option key={step} value={step}>
                            {name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <Button
                  variant="secondary"
                  onPress={() => setDelegateDialogOpen(true)}
                  isDisabled={submitting}
                >
                  {t("approvals.detail.delegate")}
                </Button>
                <Button
                  variant="danger"
                  onPress={() => {
                    setRejectComment("");
                    setReturnTo(0);
                    setRejectError(null);
                    setRejectedFields([]);
                    setReasons([]);
                    setRejectDialogOpen(true);
                  }}
                  isDisabled={submitting}
                >
                  {t("approvals.detail.reject")}
                </Button>
                <Button
                  variant="primary"
                  onPress={() => {
                    setApproveComment("");
                    setApproveDialogOpen(true);
                  }}
                  isDisabled={submitting}
                >
                  {t("approvals.detail.approve")}
                </Button>
              </>
            )}
          </div>
        )}
      </section>

      {/* Approve Dialog (optional comment) */}
      <TopAlignedModal
        isOpen={approveDialogOpen}
        onOpenChange={setApproveDialogOpen}
        isDismissable
        aria-labelledby="approve-modal-title"
      >
        <div className="p-6 space-y-4">
          <h3 id="approve-modal-title" className="text-lg font-semibold text-text">
            {t("approvals.detail.approveTitle")}
          </h3>
          <p className="text-sm text-text-muted">{t("approvals.detail.approveText")}</p>
          <TextArea
            label={t("approvals.detail.approveComment")}
            value={approveComment}
            onChange={setApproveComment}
            rows={3}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onPress={() => setApproveDialogOpen(false)}>
              {t("approvals.cancel")}
            </Button>
            <Button variant="primary" onPress={handleApprove} isDisabled={submitting}>
              {t("approvals.detail.approve")}
            </Button>
          </div>
        </div>
      </TopAlignedModal>

      {/* Reject Dialog (comment required!) */}
      <TopAlignedModal
        isOpen={rejectDialogOpen}
        onOpenChange={setRejectDialogOpen}
        isDismissable
        aria-labelledby="reject-modal-title"
      >
        <div className="p-6 space-y-4">
          <h3 id="reject-modal-title" className="text-lg font-semibold text-danger">
            {t("approvals.detail.rejectTitle")}
          </h3>
          {detail?.request.kind === "review" && (
            <RejectDetails
              detail={detail}
              fields={rejectedFields}
              onFields={setRejectedFields}
              reasons={reasons}
              onReasons={setReasons}
            />
          )}
          <p className="text-sm text-text-muted">{t("approvals.detail.rejectText")}</p>
          {detail?.rejectionScope === "choose" && (
            <label className="text-sm">
              {t("approvals.rules.returnTo")}
              <select
                className={`${controlClass} block`}
                value={returnTo}
                onChange={(event) => setReturnTo(Number(event.target.value))}
              >
                <option value={0}>{t("approvals.rules.rejectAll")}</option>
                {detail.steps
                  .filter(({ step }) => stage !== undefined && step < stage)
                  .map(({ step, name }) => (
                    <option key={step} value={step}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <TextArea
            label={t("approvals.detail.rejectComment")}
            value={rejectComment}
            onChange={(val) => {
              setRejectComment(val);
              if (rejectError) setRejectError(null);
            }}
            rows={3}
            isRequired
            isInvalid={Boolean(rejectError)}
            errorMessage={rejectError ?? undefined}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onPress={() => setRejectDialogOpen(false)}>
              {t("approvals.cancel")}
            </Button>
            <Button variant="danger" onPress={handleReject} isDisabled={submitting}>
              {t("approvals.detail.reject")}
            </Button>
          </div>
        </div>
      </TopAlignedModal>

      {/* Delegate User Dialog */}
      {delegateDialogOpen && (
        <SelectUserDialog
          title={t("approvals.detail.delegate")}
          searchLabel={t("approvals.detail.searchUser")}
          searchPlaceholder={t("approvals.detail.searchUser")}
          selectedUserLabel={t("approvals.detail.selectedUser")}
          selectColumnLabel={t("approvals.detail.select")}
          columnUserName={t("approvals.detail.userName")}
          columnAvatarLabel={t("approvals.detail.avatar")}
          columnRole={t("approvals.detail.role")}
          columnEmail={t("approvals.detail.email")}
          columnProfile={t("approvals.detail.profile")}
          cancelLabel={t("approvals.cancel")}
          doneLabel={t("approvals.detail.delegate")}
          users={mappedUsers}
          selectedId=""
          onDone={handleDelegate}
          onCancel={() => setDelegateDialogOpen(false)}
        />
      )}
      {/* Recall Confirm Dialog */}
      <ConfirmDialog
        isOpen={recallConfirmOpen}
        onOpenChange={setRecallConfirmOpen}
        title={t("approvals.detail.recallTitle")}
        message={t("approvals.detail.recallText")}
        confirmLabel={t("approvals.detail.recall")}
        cancelLabel={t("approvals.cancel")}
        tone="danger"
        busy={submitting}
        onConfirm={handleRecall}
      />
    </>
  );
}
