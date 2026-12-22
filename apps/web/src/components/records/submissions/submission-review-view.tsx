"use client";

import type { FieldValue } from "@crm/core/records";
import type { SubmissionDecisionInput, SubmissionReview } from "@crm/core/webforms";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { SelectRecordDialog } from "@/components/records/form/select-record-dialog";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { recordAllows, useModulePermission } from "@/lib/access";
import { useModule, useRecord, useUserNames } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { useDecideSubmission, useSubmission } from "./use-submissions";

const isEmpty = (value: FieldValue | undefined) =>
  value === undefined || value === null || value === "";
const same = (a: FieldValue | undefined, b: FieldValue | undefined) =>
  (isEmpty(a) && isEmpty(b)) || JSON.stringify(a) === JSON.stringify(b);

export function SubmissionReviewView({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useUiTranslations();
  const submission = useSubmission(id);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button size="sm" variant="secondary" onPress={onClose}>
          {t("modules.webforms.submissions.back")}
        </Button>
      </div>
      {submission.isError ? (
        <p role="alert" className="text-md text-danger">
          {submission.error.message}
        </p>
      ) : submission.data ? (
        <Review submission={submission.data} onClose={onClose} />
      ) : (
        <p className="text-md text-text-muted">{t("records.links.loading")}</p>
      )}
    </div>
  );
}

function Review({ submission, onClose }: { submission: SubmissionReview; onClose: () => void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const orgSlug = useOrgSlug();
  const format = useFormat();
  const ownerNames = useUserNames();
  const adapter = useMetadataDisplayAdapter();
  const { module, matches } = submission;
  const metadata = useModule(module);
  const [target, setTarget] = useState(matches[0]?.id ?? "");
  const [picking, setPicking] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Fields whose side the member picked; the others follow the default. */
  const [picks, setPicks] = useState<Readonly<Record<string, boolean>>>({});
  const record = useRecord(module, target);
  const existing = target ? record.data : undefined;
  const mayEdit = useModulePermission(module, "edit") && recordAllows(existing?.$access, "edit");
  const decide = useDecideSubmission(submission);
  const waiting = !submission.decision;

  const fields = useMemo(
    () =>
      new Map(
        metadata.data
          ? adapter.adaptModule(metadata.data).fields.map((field) => [field.apiName, field])
          : [],
      ),
    [adapter, metadata.data],
  );
  const differs = (name: string, value: FieldValue) => !same(existing?.fields[name], value);
  /** By default a merge only fills what the record does not know yet. */
  const takes = (name: string) => picks[name] ?? isEmpty(existing?.fields[name]);
  const mergeFields = submission.fields
    .filter((field) => field.editable && differs(field.apiName, field.value))
    .map((field) => field.apiName)
    .filter(takes);

  async function run(input: SubmissionDecisionInput) {
    setError(null);
    try {
      const { recordId } = await decide.mutateAsync(input);
      if (recordId) router.push(moduleRecordPath(orgSlug, module, recordId));
      else onClose();
    } catch (failure) {
      setRejecting(false);
      setError(
        failure instanceof Error ? failure.message : t("modules.webforms.submissions.failed"),
      );
    }
  }

  const view = (name: string, value: FieldValue | undefined) => {
    const field = fields.get(name);
    if (isEmpty(value) || !field)
      return (
        <span className="text-text-muted">
          {isEmpty(value) ? t("modules.webforms.submissions.emptyValue") : String(value)}
        </span>
      );
    return (
      <FieldValueView field={field} value={value ?? null} ownerNames={ownerNames} format={format} />
    );
  };
  const matchName = (recordId: string) =>
    matches.find((match) => match.id === recordId)?.name ?? recordId;

  return (
    <>
      <h2 className="text-lg font-semibold text-text-strong">
        {submission.name || t("modules.webforms.submissions.unnamed")} · {submission.formName}
      </h2>
      {error ? (
        <p role="alert" className="text-md text-danger">
          {error}
        </p>
      ) : null}
      {!waiting ? (
        <p className="text-md">
          {t(`modules.webforms.submissions.${submission.decision ?? "approved"}`)} ·{" "}
          {submission.decidedBy}
        </p>
      ) : null}
      {waiting && !submission.canDecide ? (
        <p className="text-md text-text-muted">{t("modules.webforms.submissions.readOnly")}</p>
      ) : null}
      {submission.hiddenFieldCount ? (
        <p className="text-md text-text-muted">
          {t("modules.webforms.submissions.hiddenFields", { count: submission.hiddenFieldCount })}
        </p>
      ) : null}
      {waiting ? (
        <div className="flex flex-wrap items-center gap-3 text-md">
          {matches.length > 1 ? (
            <label className="flex items-center gap-2">
              {t("modules.webforms.submissions.chooseMatch")}
              <select
                className="rounded border border-border bg-surface px-2 py-1"
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
                  setPicks({});
                }}
              >
                {matches.some((match) => match.id === target) ? null : (
                  <option value={target}>{target}</option>
                )}
                {matches.map((match) => (
                  <option key={match.id} value={match.id}>
                    {match.name}
                  </option>
                ))}
              </select>
            </label>
          ) : matches.length === 0 && !target ? (
            <span className="text-text-muted">{t("modules.webforms.submissions.noMatch")}</span>
          ) : null}
          <Button size="sm" variant="secondary" onPress={() => setPicking(true)}>
            {t("modules.webforms.submissions.otherRecord")}
          </Button>
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-md">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="px-2 py-2 font-semibold">{t("modules.webforms.submissions.field")}</th>
              <th className="px-2 py-2 font-semibold">
                {t("modules.webforms.submissions.submitted")}
              </th>
              {target ? (
                <th className="px-2 py-2 font-semibold">
                  {t("modules.webforms.submissions.existing")}
                  {": "}
                  <Link
                    href={moduleRecordPath(orgSlug, module, target)}
                    className="text-primary hover:underline"
                  >
                    {typeof existing?.fields.Full_Name === "string"
                      ? existing.fields.Full_Name
                      : matchName(target)}
                  </Link>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {submission.fields.map(({ apiName, label, value, editable }) => {
              const text = fields.get(apiName)?.label ?? label;
              const choice = existing && mayEdit && waiting && editable && differs(apiName, value);
              const side = (submitted: boolean) =>
                choice ? (
                  <input
                    type="radio"
                    name={`merge-${apiName}`}
                    aria-label={t(
                      submitted
                        ? "modules.webforms.submissions.useSubmitted"
                        : "modules.webforms.submissions.keepExisting",
                      { field: text },
                    )}
                    checked={takes(apiName) === submitted}
                    onChange={() => setPicks({ ...picks, [apiName]: submitted })}
                  />
                ) : null;
              return (
                <tr key={apiName} className="border-b border-border last:border-b-0">
                  <th scope="row" className="px-2 py-2 font-semibold">
                    {text}
                  </th>
                  <td className="px-2 py-2">
                    <span className="flex items-center gap-2">
                      {side(true)}
                      {view(apiName, value)}
                    </span>
                  </td>
                  {target ? (
                    <td className="px-2 py-2">
                      <span className="flex items-center gap-2">
                        {side(false)}
                        {existing ? view(apiName, existing.fields[apiName]) : null}
                      </span>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {waiting && submission.canDecide ? (
        <div className="flex flex-wrap gap-3">
          {target ? (
            <Button
              variant="primary"
              isDisabled={!existing || !mayEdit || decide.isPending}
              onPress={() => void run({ action: "merge", recordId: target, fields: mergeFields })}
            >
              {t("modules.webforms.submissions.merge")}
            </Button>
          ) : null}
          {submission.canCreate ? (
            <Button
              variant={target ? "secondary" : "primary"}
              isDisabled={decide.isPending}
              onPress={() => void run({ action: "approve" })}
            >
              {t("modules.webforms.submissions.approve", {
                module: metadata.data ? adapter.adaptModule(metadata.data).singularLabel : module,
              })}
            </Button>
          ) : null}
          <Button
            variant="secondary"
            isDisabled={decide.isPending}
            onPress={() => setRejecting(true)}
          >
            {t("modules.webforms.submissions.reject")}
          </Button>
        </div>
      ) : null}
      {picking ? (
        <SelectRecordDialog
          module={module}
          selectedId={target || undefined}
          ownerNames={ownerNames}
          onCancel={() => setPicking(false)}
          onDone={(reference) => {
            setTarget(reference.id);
            setPicks({});
            setPicking(false);
          }}
        />
      ) : null}
      {rejecting ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open && !decide.isPending) setRejecting(false);
          }}
          title={t("modules.webforms.submissions.rejectTitle")}
          message={t("modules.webforms.submissions.rejectMessage")}
          confirmLabel={t("modules.webforms.submissions.reject")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={decide.isPending}
          onConfirm={() => run({ action: "reject" })}
        />
      ) : null}
    </>
  );
}
