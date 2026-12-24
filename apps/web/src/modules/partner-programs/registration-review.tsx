"use client";

import type { RegistrationReview as Review } from "@crm/core/partners";
import { REJECT_REASONS } from "@crm/core/records/partners";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { optionTexts } from "@/i18n/name-translations";
import { moduleRecordPath } from "@/lib/crm-paths";
import { Choice } from "@/modules/automation-rules/controls";
import { decideRegistration, findRegistrationAccounts, registrationReview } from "./review-actions";
import { FormDialog } from "./shared";

/** What a reviewer has to know about a registered deal, with the two answers it can get. */
export function RegistrationReview({ orgSlug, recordId }: { orgSlug: string; recordId: string }) {
  const t = useUiTranslations();
  const metadata = useMetadataDisplayAdapter();
  const queries = useQueryClient();
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  const { data: review } = useQuery({
    queryKey: ["deal-registration-review", orgSlug, recordId],
    queryFn: async () => {
      const answer = await registrationReview(orgSlug, recordId);
      return answer.ok ? answer.value : null;
    },
    retry: false,
  });
  if (!review) return null;
  const close = () => setOpen(null);
  const done = () => {
    close();
    void queries.invalidateQueries();
  };
  return (
    <section
      aria-label={t("partners.review.title")}
      className="mb-3 space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 className="font-semibold text-text">{t("partners.review.title")}</h2>
      {review.conflicts.length + review.concealed > 0 ? (
        <>
          <p className="text-sm text-text">{t("partners.review.conflicts")}</p>
          <ul className="space-y-1 text-sm">
            {review.conflicts.map((one) => (
              <li key={`${one.module}:${one.id}`}>
                {metadata.getModuleSingular(one.module)}:{" "}
                <Link href={moduleRecordPath(orgSlug, one.module, one.id)}>{one.name}</Link>{" "}
                <span className="text-text-muted">
                  ({one.why.map((why) => t(`partners.review.why.${why}`)).join(", ")})
                </span>
              </li>
            ))}
          </ul>
          {review.concealed > 0 && (
            <p className="text-sm text-text-muted">
              {t("partners.review.concealed", { count: review.concealed })}
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-text">{t("partners.review.noConflicts")}</p>
      )}
      <div className="flex gap-3">
        <Button onPress={() => setOpen("approve")}>{t("partners.review.approve")}</Button>
        <Button variant="secondary" onPress={() => setOpen("reject")}>
          {t("partners.review.reject")}
        </Button>
      </div>
      {open === "approve" && (
        <Approve
          orgSlug={orgSlug}
          recordId={recordId}
          review={review}
          onClose={close}
          onSaved={done}
        />
      )}
      {open === "reject" && (
        <Reject
          orgSlug={orgSlug}
          recordId={recordId}
          review={review}
          onClose={close}
          onSaved={done}
        />
      )}
    </section>
  );
}

interface AnswerProps {
  orgSlug: string;
  recordId: string;
  review: Review;
  onClose: () => void;
  onSaved: () => void;
}

function Approve({ orgSlug, recordId, review, onClose, onSaved }: AnswerProps) {
  const t = useUiTranslations();
  const known = review.conflicts.filter((one) => one.module === "Accounts");
  const [accounts, setAccounts] = useState<readonly { id: string; name: string }[]>(known);
  const [query, setQuery] = useState("");
  const [account, setAccount] = useState(review.existing ? (known[0]?.id ?? "") : "new");
  const [comment, setComment] = useState("");
  return (
    <FormDialog
      title={t("partners.review.approveTitle")}
      confirm={t("partners.review.approve")}
      ready={Boolean(account)}
      onSave={() =>
        decideRegistration(orgSlug, recordId, {
          approve: true,
          accountId: account === "new" ? null : account,
          comment,
          seen: review.seen,
        })
      }
      onClose={onClose}
      onSaved={onSaved}
    >
      <p className="text-sm text-text-muted">{t("partners.review.approveHelp")}</p>
      <div className="flex items-end gap-3">
        <TextField
          label={t("partners.review.findAccount")}
          value={query}
          onChange={setQuery}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
        <Button
          variant="secondary"
          onPress={async () => {
            const answer = await findRegistrationAccounts(orgSlug, query).catch(() => null);
            if (!answer?.ok) return;
            setAccounts(answer.value);
            setAccount(answer.value[0]?.id ?? (review.existing ? "" : "new"));
          }}
        >
          {t("partners.review.find")}
        </Button>
      </div>
      <Choice
        label={t("partners.review.account")}
        value={account}
        options={[
          ...(review.existing
            ? account
              ? []
              : [{ id: "", label: t("partners.review.chooseAccount") }]
            : [{ id: "new", label: t("partners.review.newAccount", { name: review.customer }) }]),
          ...accounts.map(({ id, name }) => ({ id, label: name })),
        ]}
        onChange={setAccount}
      />
      <TextArea
        label={t("partners.review.comment")}
        maxLength={2000}
        value={comment}
        onChange={setComment}
      />
    </FormDialog>
  );
}

function Reject({ orgSlug, recordId, review, onClose, onSaved }: AnswerProps) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const name = optionTexts(null, language, "Deal_Registrations", "Reject_Reason");
  return (
    <FormDialog
      title={t("partners.review.rejectTitle")}
      confirm={t("partners.review.reject")}
      ready={Boolean(reason)}
      onSave={() =>
        decideRegistration(orgSlug, recordId, {
          approve: false,
          reason,
          comment,
          seen: review.seen,
        })
      }
      onClose={onClose}
      onSaved={onSaved}
    >
      <p className="text-sm text-text-muted">{t("partners.review.rejectHelp")}</p>
      <Choice
        label={t("partners.review.reason")}
        value={reason}
        options={[
          ...(reason ? [] : [{ id: "", label: t("partners.review.chooseReason") }]),
          ...REJECT_REASONS.map((one) => ({
            id: one as string,
            label: name?.({ storedValue: one, displayValue: one }) ?? one,
          })),
        ]}
        onChange={setReason}
      />
      <TextArea
        label={t("partners.review.comment")}
        maxLength={2000}
        value={comment}
        onChange={setComment}
      />
    </FormDialog>
  );
}
