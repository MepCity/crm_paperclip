"use client";

import { formatDateTime } from "@crm/core/format";
import type { SubmissionReason, SubmissionSummary } from "@crm/core/webforms";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUserNames } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { SubmissionReviewView } from "./submission-review-view";
import { SUBMISSIONS_PAGE_SIZE, useSubmissions } from "./use-submissions";

export const REASON_KEYS = {
  duplicate_pending_approval: "modules.webforms.submissions.reasonDuplicate",
  pending_approval: "modules.webforms.submissions.reasonApproval",
  pending_double_opt_in: "modules.webforms.submissions.reasonOptIn",
} as const satisfies Record<SubmissionReason, MessageKey>;

/** Submissions of one module, of one form or, for web form managers, of all forms. */
export function SubmissionsPanel({ module, formId }: { module?: string; formId?: string }) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const format = useFormat();
  const [state, setState] = useState<"waiting" | "decided">("waiting");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [kind, setKind] = useState<"all" | "unique" | "duplicate">("all");
  const [ownerId, setOwnerId] = useState("");
  const userNames = useUserNames();
  const list = useSubmissions({
    module,
    formId,
    state,
    page,
    ...(kind === "all" ? {} : { kind }),
    ...(ownerId ? { ownerId } : {}),
  });
  const waiting = useSubmissions({ module, formId }).data?.total;
  const rows = list.data?.submissions ?? [];
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / SUBMISSIONS_PAGE_SIZE));
  if (list.data && page > pages) setPage(pages);

  if (openId) return <SubmissionReviewView id={openId} onClose={() => setOpenId(null)} />;

  const result = (row: SubmissionSummary) =>
    row.decision ? (
      <Badge variant={row.decision === "rejected" ? "neutral" : "success"}>
        {t(`modules.webforms.submissions.${row.decision}`)}
      </Badge>
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2">
        {(["waiting", "decided"] as const).map((value) => (
          <Button
            key={value}
            size="sm"
            variant={state === value ? "primary" : "secondary"}
            aria-pressed={state === value}
            onPress={() => {
              setState(value);
              setPage(1);
            }}
          >
            {t(`modules.webforms.submissions.${value}`)}
            {value === "waiting" && waiting !== undefined ? ` (${waiting})` : ""}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Select
          label={t("modules.webforms.submissions.ownerFilter")}
          items={[
            { id: "", name: t("modules.webforms.submissions.allUsers") },
            ...Object.entries(userNames).map(([id, name]) => ({ id, name })),
          ]}
          selectedKey={ownerId}
          onSelectionChange={(key) => {
            setOwnerId(String(key ?? ""));
            setPage(1);
          }}
          className="w-56"
        >
          {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
        </Select>
        <fieldset
          aria-label={t("modules.webforms.submissions.kindFilter")}
          className="m-0 flex gap-2 border-0 p-0"
        >
          {(["all", "unique", "duplicate"] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={kind === value ? "primary" : "secondary"}
              aria-pressed={kind === value}
              onPress={() => {
                setKind(value);
                setPage(1);
              }}
            >
              {t(
                value === "all"
                  ? "modules.webforms.submissions.kindAll"
                  : value === "unique"
                    ? "modules.webforms.submissions.kindUnique"
                    : "modules.webforms.submissions.kindDuplicate",
              )}
            </Button>
          ))}
        </fieldset>
      </div>
      {list.isError ? (
        <p role="alert" className="text-md text-danger">
          {t("modules.webforms.submissions.loadFailed")}
        </p>
      ) : list.isPending ? (
        <p className="text-md text-text-muted">{t("records.links.loading")}</p>
      ) : rows.length === 0 ? (
        <p className="py-6 text-md text-text-muted">
          {t(
            state === "waiting"
              ? "modules.webforms.submissions.empty"
              : "modules.webforms.submissions.emptyDecided",
          )}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-md">
            <thead>
              <tr className="border-b border-border text-text-muted">
                {(state === "waiting"
                  ? (["name", "email", "form", "reason", "received"] as const)
                  : (["form", "reason", "received", "result", "decidedBy"] as const)
                ).map((key) => (
                  <th key={key} className="px-2 py-2 font-semibold">
                    {t(`modules.webforms.submissions.${key}`)}
                  </th>
                ))}
                <th className="px-2 py-2">
                  <span className="sr-only">{t("records.links.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-border last:border-b-0">
                  {state === "waiting" ? (
                    <>
                      <td className="px-2 py-2 font-semibold">
                        {row.name || t("modules.webforms.submissions.unnamed")}
                      </td>
                      <td className="px-2 py-2">{row.email}</td>
                    </>
                  ) : null}
                  <td className="px-2 py-2">{row.formName}</td>
                  <td className="px-2 py-2">{t(REASON_KEYS[row.reason])}</td>
                  <td className="px-2 py-2">{formatDateTime(row.createdAt, format)}</td>
                  {state === "decided" ? (
                    <>
                      <td className="px-2 py-2">{result(row)}</td>
                      <td className="px-2 py-2">
                        {row.decidedBy}
                        {row.decidedAt ? ` · ${formatDateTime(row.decidedAt, format)}` : ""}
                      </td>
                    </>
                  ) : null}
                  <td className="px-2 py-2 text-right">
                    {state === "waiting" ? (
                      <Button size="sm" variant="secondary" onPress={() => setOpenId(row.id)}>
                        {t("modules.webforms.submissions.review")}
                      </Button>
                    ) : row.recordId ? (
                      <Link
                        href={moduleRecordPath(orgSlug, row.module, row.recordId)}
                        className="text-primary hover:underline"
                      >
                        {t("modules.webforms.submissions.openRecord")}
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 ? (
        <div className="flex items-center justify-end gap-3">
          <span className="text-md text-text-muted">
            {t("modules.webforms.submissions.page", { page, pages })}
          </span>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={page <= 1}
            onPress={() => setPage(page - 1)}
          >
            {t("modules.webforms.submissions.previous")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={page >= pages}
            onPress={() => setPage(page + 1)}
          >
            {t("modules.webforms.submissions.next")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
