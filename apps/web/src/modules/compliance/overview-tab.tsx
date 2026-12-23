"use client";

import type { OverviewFilter } from "@crm/core/compliance";
import { BASES, CONSENT_STATES } from "@crm/core/compliance/model";
import { formatDateTime, formatNumber } from "@crm/core/format";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { finishRequest, loadOverview, loadOverviewRecords } from "./actions";
import { Problem } from "./problem";
import type { Overview } from "./types";

type Shown = {
  title: string;
  module: string;
  records: { id: string; name: string }[];
  total: number;
};

export function OverviewTab({
  orgSlug,
  initial,
  users,
}: {
  orgSlug: string;
  initial: Overview;
  users: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const [overview, setOverview] = useState(initial);
  const [shown, setShown] = useState<Shown | null>(null);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const [pending, setPending] = useState(false);
  const { modules, requests, erasures } = overview;
  const open = async (module: string, title: string, filter: OverviewFilter) => {
    const answer = await loadOverviewRecords(orgSlug, module, filter).catch(() => NO_ANSWER);
    setResult(answer);
    if (answer.ok) setShown({ title, module, ...answer.value });
  };
  const finish = async (id: string, remove: boolean) => {
    setPending(true);
    const answer = await finishRequest(orgSlug, id, remove).catch(() => NO_ANSWER);
    const fresh = answer.ok ? await loadOverview(orgSlug).catch(() => NO_ANSWER) : answer;
    setPending(false);
    setResult(fresh);
    if (fresh.ok) setOverview(fresh.value);
  };
  const row = (
    label: string,
    value: (one: (typeof modules)[number]) => number,
    filter: OverviewFilter,
  ) => (
    <TableRow key={label}>
      <TableCell>{label}</TableCell>
      {modules.map((one) => {
        const count = value(one);
        const number = formatNumber(count, format);
        const title = `${display.getModulePlural(one.module)}: ${label}`;
        return (
          <TableCell key={one.module}>
            {count > 0 ? (
              <button
                type="button"
                className="tabular-nums text-primary hover:underline"
                aria-label={`${title}, ${number}`}
                onClick={() => void open(one.module, title, filter)}
              >
                {number}
              </button>
            ) : (
              <span className="tabular-nums text-text-muted">{number}</span>
            )}
          </TableCell>
        );
      })}
    </TableRow>
  );
  const table = (title: string, first: string, children: React.ReactNode) => (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-lg font-semibold text-text">{title}</h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{first}</TableHead>
            {modules.map(({ module }) => (
              <TableHead key={module}>{display.getModulePlural(module)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </section>
  );
  return (
    <>
      <Problem result={result} />
      <section aria-label={t("compliance.requests.open")} className="space-y-2">
        <h3 className="text-lg font-semibold text-text">{t("compliance.overview.requests")}</h3>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("compliance.overview.person")}</TableHead>
              <TableHead>{t("compliance.requests.type")}</TableHead>
              <TableHead>{t("compliance.overview.received")}</TableHead>
              <TableHead>{t("compliance.requests.note")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("compliance.overview.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={5} emptyMessage={t("compliance.overview.noRequests")}>
            {requests.map((request) => (
              <TableRow key={request.id}>
                <TableCell>
                  <Link
                    href={`${moduleRecordPath(orgSlug, request.module, request.recordId)}#data-privacy`}
                  >
                    {request.name || t("compliance.record.unknown")}
                  </Link>
                  <span className="block text-sm text-text-muted">
                    {display.getModuleSingular(request.module)}
                  </span>
                </TableCell>
                <TableCell>{t(`compliance.types.${request.type}`)}</TableCell>
                <TableCell>
                  {formatDateTime(request.createdAt, format)}
                  <span className="block text-sm text-text-muted">
                    {t(
                      request.via === "link"
                        ? "compliance.overview.byLink"
                        : "compliance.overview.byHand",
                    )}
                  </span>
                </TableCell>
                <TableCell>
                  <span className="block max-w-sm whitespace-pre-line">{request.note}</span>
                </TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={pending}
                    onPress={() => void finish(request.id, false)}
                  >
                    {t("compliance.requests.finish")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={pending}
                    onPress={() => void finish(request.id, true)}
                  >
                    {t("compliance.requests.remove")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      {table(
        t("compliance.overview.bases"),
        t("compliance.record.basis"),
        <>
          {BASES.map((basis) =>
            row(t(`compliance.bases.${basis}`), (one) => one.bases[basis], { basis }),
          )}
          {row(t("compliance.overview.stopped"), (one) => one.stopped, { stopped: true })}
        </>,
      )}
      {table(
        t("compliance.overview.consents"),
        t("compliance.record.consent"),
        CONSENT_STATES.map((consent) =>
          row(t(`compliance.states.${consent}`), (one) => one.consents[consent], { consent }),
        ),
      )}
      <section aria-label={t("compliance.overview.erasures")} className="space-y-2">
        <h3 className="text-lg font-semibold text-text">{t("compliance.overview.erasures")}</h3>
        <p className="max-w-3xl text-sm text-text-muted">{t("compliance.overview.erasuresHelp")}</p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("compliance.overview.erasedAt")}</TableHead>
              <TableHead>{t("compliance.overview.erasedBy")}</TableHead>
              <TableHead>{t("compliance.overview.records")}</TableHead>
              <TableHead>{t("compliance.overview.blocked")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={4} emptyMessage={t("compliance.overview.noErasures")}>
            {erasures.map((one) => (
              <TableRow key={one.id}>
                <TableCell>{formatDateTime(one.erasedAt, format)}</TableCell>
                <TableCell>{users[one.erasedBy] ?? t("compliance.record.unknown")}</TableCell>
                <TableCell>{formatNumber(one.records, format)}</TableCell>
                <TableCell>
                  {t(one.blocked ? "compliance.overview.yes" : "compliance.overview.no")}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      {shown && (
        <DialogFrame title={shown.title} onClose={() => setShown(null)}>
          {shown.total > shown.records.length && (
            <p className="text-sm text-text-muted">
              {t("compliance.overview.firstOf", {
                shown: shown.records.length,
                total: formatNumber(shown.total, format),
              })}
            </p>
          )}
          <ul className="max-h-96 space-y-1 overflow-y-auto text-md">
            {shown.records.map((record) => (
              <li key={record.id}>
                <Link href={moduleRecordPath(orgSlug, shown.module, record.id)}>
                  {record.name || t("compliance.record.unknown")}
                </Link>
              </li>
            ))}
          </ul>
        </DialogFrame>
      )}
    </>
  );
}
