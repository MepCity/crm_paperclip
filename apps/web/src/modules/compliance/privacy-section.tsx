"use client";

import type { PersonRequest, PrivacyEvent } from "@crm/core/compliance/model";
import { formatDate, formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import { changeStopped, finishRequest } from "./actions";
import { BasisDialog, ConsentDialog, LinkDialog, RequestDialog } from "./dialogs";
import { EraseDialog } from "./erase-dialog";
import { useHandover } from "./handover";
import { Problem } from "./problem";
import type { Privacy } from "./types";

type Open = "basis" | "consent" | "consentLink" | "request" | "requestLink" | "stop" | "erase";

const EVENTS = [
  "basis",
  "consent_asked",
  "consent_given",
  "consent_refused",
  "request_link",
  "request_added",
  "request_closed",
  "request_removed",
  "stopped",
  "resumed",
  "downloaded",
] as const;

export function PrivacySection({
  orgSlug,
  module,
  recordId,
  privacy,
  editHref,
  listHref,
  users,
  onChanged,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  privacy: Privacy;
  editHref: string;
  listHref: string;
  users: Readonly<Record<string, string>>;
  onChanged: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const [open, setOpen] = useState<Open | null>(null);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [pending, setPending] = useState(false);
  const handover = useHandover(orgSlug, users);
  const place = { orgSlug, module, recordId };
  const { consent, stopped, manages } = privacy;
  const who = (id: string | null) =>
    id === null ? t("compliance.record.person") : (users[id] ?? t("compliance.record.unknown"));
  const run = async (work: Promise<Result<unknown>>) => {
    setPending(true);
    const outcome = await work.catch(() => NO_ANSWER);
    setPending(false);
    setResult(outcome);
    if (outcome.ok) onChanged();
    return outcome.ok;
  };
  const done = () => {
    setOpen(null);
    setResult(null);
    onChanged();
  };
  const channels = consent.channels
    .map((channel) => t(`compliance.channels.${channel}`))
    .join(", ");
  const line = ({ kind, detail }: PrivacyEvent): string => {
    const known = EVENTS.find((one) => one === kind);
    if (!known) return kind;
    const type = typeof detail.type === "string" ? detail.type : null;
    const types = Array.isArray(detail.types) ? detail.types : type ? [type] : [];
    const remark = typeof detail.note === "string" && detail.note ? `: ${detail.note}` : "";
    return (
      t(`compliance.events.${known}`, {
        types: types.map((one) => t(`compliance.types.${one}` as MessageKey)).join(", "),
        from: t(`compliance.bases.${String(detail.from ?? "not_applicable")}` as MessageKey),
        to: t(`compliance.bases.${String(detail.to ?? "not_applicable")}` as MessageKey),
      }) + remark
    );
  };
  const actions = (request: PersonRequest) => {
    if (request.type === "rectify")
      return <Link href={editHref}>{t("compliance.requests.edit")}</Link>;
    if (request.type === "stop")
      return (
        !stopped && (
          <Button variant="ghost" size="sm" onPress={() => setOpen("stop")}>
            {t("compliance.record.stop")}
          </Button>
        )
      );
    if (request.type === "delete")
      return (
        <Button variant="ghost" size="sm" onPress={() => setOpen("erase")}>
          {t("compliance.record.erase")}
        </Button>
      );
    const type = request.type;
    return (
      <Button
        variant="ghost"
        size="sm"
        isDisabled={pending}
        onPress={() => void run(handover(module, recordId, type))}
      >
        {t("compliance.requests.download")}
      </Button>
    );
  };
  return (
    <section
      id="data-privacy"
      aria-label={t("compliance.record.title")}
      className="detail-card space-y-4 p-5"
    >
      <h3 className="detail-section-title">{t("compliance.record.title")}</h3>
      <Problem result={result} />
      <dl className="grid gap-x-8 gap-y-3 text-md sm:grid-cols-2">
        <div>
          <dt className="text-sm text-text-muted">{t("compliance.record.source")}</dt>
          <dd className="text-text">
            {privacy.source
              ? t(`compliance.sources.${privacy.source}` as MessageKey)
              : t("compliance.record.unknown")}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">{t("compliance.record.fields")}</dt>
          <dd className="text-text">
            {t("compliance.record.fieldCounts", {
              normal: privacy.normal,
              sensitive: privacy.sensitive,
            })}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">{t("compliance.record.basis")}</dt>
          <dd className="flex flex-wrap items-center gap-2 text-text">
            {t(`compliance.bases.${privacy.basis}`)}
            <Button variant="ghost" size="sm" onPress={() => setOpen("basis")}>
              {t("compliance.record.changeBasis")}
            </Button>
            {privacy.note && (
              <span className="basis-full text-sm text-text-muted">{privacy.note}</span>
            )}
          </dd>
        </div>
        {privacy.basis === "consent" && (
          <div>
            <dt className="text-sm text-text-muted">{t("compliance.record.consent")}</dt>
            <dd className="space-y-1 text-text">
              <p>
                {t(`compliance.states.${consent.state}`)}
                {consent.givenOn &&
                  ` (${formatDate(consent.givenOn, format)}${
                    consent.method
                      ? `, ${t(`compliance.methods.${consent.method}` as MessageKey)}`
                      : ""
                  })`}
              </p>
              {consent.expiresAt &&
                (consent.state === "waiting" || consent.state === "obtained") && (
                  <p className="text-sm text-text-muted">
                    {t(
                      consent.state === "waiting"
                        ? "compliance.record.answerUntil"
                        : "compliance.record.validUntil",
                      { date: formatDateTime(consent.expiresAt, format) },
                    )}
                  </p>
                )}
              {channels && (
                <p className="text-sm text-text-muted">
                  {t("compliance.record.allowed", { channels })}
                </p>
              )}
              <p className="text-sm text-text-muted">
                {t(consent.shared ? "compliance.record.shared" : "compliance.record.notShared")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onPress={() => setOpen("consentLink")}>
                  {t("compliance.record.askConsent")}
                </Button>
                <Button variant="secondary" size="sm" onPress={() => setOpen("consent")}>
                  {t("compliance.record.writeConsent")}
                </Button>
              </div>
            </dd>
          </div>
        )}
      </dl>
      <div className="space-y-2">
        <h4 className="font-semibold text-text">{t("compliance.requests.title")}</h4>
        {privacy.requests.length === 0 && (
          <p className="text-sm text-text-muted">{t("compliance.requests.none")}</p>
        )}
        <ul className="divide-y divide-border">
          {privacy.requests.map((request) => (
            <li
              key={request.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
            >
              <span className="font-semibold text-text">
                {t(`compliance.types.${request.type}`)}
              </span>
              <span className="text-text-muted">
                {t(`compliance.requests.${request.status}`)}, {who(request.createdBy)},{" "}
                {formatDateTime(request.createdAt, format)}
              </span>
              {request.note && <span className="basis-full text-text">{request.note}</span>}
              {manages && request.status === "open" && (
                <span className="flex flex-wrap items-center gap-2">
                  {actions(request)}
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={pending}
                    onPress={() => void run(finishRequest(orgSlug, request.id, false))}
                  >
                    {t("compliance.requests.finish")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={pending}
                    onPress={() => void run(finishRequest(orgSlug, request.id, true))}
                  >
                    {t("compliance.requests.remove")}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onPress={() => setOpen("request")}>
            {t("compliance.requests.add")}
          </Button>
          <Button variant="secondary" size="sm" onPress={() => setOpen("requestLink")}>
            {t("compliance.requests.link")}
          </Button>
          {manages && (
            <>
              <Button variant="secondary" size="sm" onPress={() => setOpen("stop")}>
                {t(stopped ? "compliance.record.resume" : "compliance.record.stop")}
              </Button>
              <Button variant="secondary" size="sm" onPress={() => setOpen("erase")}>
                {t("compliance.record.erase")}
              </Button>
            </>
          )}
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-sm font-semibold text-text">
          {t("compliance.record.history")}
        </summary>
        <ul className="mt-2 space-y-1 text-sm text-text">
          {privacy.history.length === 0 && (
            <li className="text-text-muted">{t("compliance.record.noHistory")}</li>
          )}
          {privacy.history.map((event) => (
            <li key={event.id}>
              {line(event)}{" "}
              <span className="text-text-muted">
                {who(event.actorId)}, {formatDateTime(event.at, format)}
              </span>
            </li>
          ))}
        </ul>
      </details>
      {open === "basis" && (
        <BasisDialog
          orgSlug={orgSlug}
          module={module}
          ids={[recordId]}
          current={{ basis: privacy.basis, note: privacy.note }}
          onClose={() => setOpen(null)}
          onSaved={done}
        />
      )}
      {open === "consent" && (
        <ConsentDialog {...place} onClose={() => setOpen(null)} onSaved={done} />
      )}
      {(open === "consentLink" || open === "requestLink") && (
        <LinkDialog
          {...place}
          purpose={open === "consentLink" ? "consent" : "request"}
          onClose={done}
        />
      )}
      {open === "request" && (
        <RequestDialog {...place} onClose={() => setOpen(null)} onSaved={done} />
      )}
      <ConfirmDialog
        isOpen={open === "stop"}
        title={t(stopped ? "compliance.record.resumeTitle" : "compliance.record.stopTitle")}
        message={t(stopped ? "compliance.record.resumeText" : "compliance.record.stopText")}
        confirmLabel={t(stopped ? "compliance.record.resume" : "compliance.record.stop")}
        cancelLabel={t("common.actions.cancel")}
        onOpenChange={(shown) => {
          if (!shown) setOpen(null);
        }}
        onConfirm={async () => {
          await run(changeStopped(orgSlug, module, recordId, !stopped));
          setOpen(null);
        }}
      />
      {open === "erase" && (
        <EraseDialog
          {...place}
          onClose={() => setOpen(null)}
          onErased={() => {
            // The record is gone: every list and page has to be read again.
            router.push(listHref);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
