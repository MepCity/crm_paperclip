"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { fetchPortalCommissions, PortalApiError } from "./portal-client";
import { usePortal } from "./portal-context";
import { portalErrorMessage } from "./portal-messages";
import { PortalNotFound } from "./portal-not-found";
import type { PortalCommissions } from "./types";

const SUMS = ["pending", "approved", "open", "paid"] as const;
const COLUMNS = ["day", "sale", "amount", "state", "payouts"] as const;

/** What the partner earned and was paid; how it is worked out is not told here. */
export function PortalCommissionsPage() {
  const { slug, session, loading } = usePortal();
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [shown, setShown] = useState<PortalCommissions | null>(null);
  const [page, setPage] = useState(1);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Only the newest request may change the page.
  const asked = useRef(0);
  const load = useCallback(
    async (wanted: number) => {
      asked.current += 1;
      const request = asked.current;
      try {
        const found = await fetchPortalCommissions(slug, wanted);
        if (request !== asked.current) return;
        setShown(found);
        setPage(wanted);
        setError(null);
      } catch (failure) {
        if (request !== asked.current) return;
        if (failure instanceof PortalApiError && failure.status === 404) setNotFound(true);
        else setError(failure ?? new Error());
      }
    },
    [slug],
  );
  const signedIn = Boolean(session);
  useEffect(() => {
    if (!loading && signedIn) void load(1);
  }, [loading, signedIn, load]);

  if (notFound)
    return (
      <PortalNotFound
        slug={slug}
        title={t("publicPages.portal.notFound.title")}
        message={t("publicPages.portal.notFound.message")}
      />
    );
  const failure = error ? (
    <p role="alert" className="text-sm text-[var(--color-danger)]">
      {portalErrorMessage(error, t, "publicPages.portal.errors.loadRecordsFailed")}
    </p>
  ) : null;
  if (!shown)
    return (
      failure ?? (
        <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
          {t("publicPages.portal.loading")}
        </div>
      )
    );
  const amount = new Intl.NumberFormat(language, { style: "currency", currency: shown.currency });
  const dates = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" });
  const day = (value: string) => dates.format(new Date(`${value}T00:00:00Z`));
  const pages = Math.max(1, Math.ceil(shown.count / shown.perPage));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--color-text)]">
          {t("publicPages.portal.commissions.title")}
        </h1>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          {t("publicPages.portal.commissions.subtitle")}
        </p>
      </div>
      {failure}
      <dl className="grid gap-3 sm:grid-cols-4">
        {SUMS.map((sum) => (
          <div
            key={sum}
            className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
          >
            <dt className="text-xs text-[var(--color-text-muted)]">
              {t(`publicPages.portal.commissions.sums.${sum}`)}
            </dt>
            <dd className="text-lg font-semibold text-[var(--color-text)]">
              {amount.format(shown[sum])}
            </dd>
          </div>
        ))}
      </dl>
      <div className="overflow-x-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]">
        <table className="w-full text-left text-sm text-[var(--color-text)]">
          <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-text-muted)]">
            <tr>
              {COLUMNS.map((column) => (
                <th key={column} scope="col" className="px-4 py-3 font-semibold">
                  {t(`publicPages.portal.commissions.columns.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.rows.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} className="px-4 py-8 text-center">
                  {t("publicPages.portal.commissions.empty")}
                </td>
              </tr>
            )}
            {shown.rows.map((row) => (
              <tr key={row.id} className="border-b border-[var(--color-border)] last:border-0">
                <td className="px-4 py-3">{day(row.day)}</td>
                <td className="px-4 py-3">
                  {row.period
                    ? t("publicPages.portal.commissions.period", {
                        from: day(row.period.from),
                        to: day(row.period.to),
                      })
                    : (row.name ?? "—")}
                </td>
                <td className="px-4 py-3">{amount.format(row.amount)}</td>
                <td className="px-4 py-3">
                  {t(`publicPages.portal.commissions.states.${row.state}`)}
                </td>
                <td className="px-4 py-3">
                  {row.payouts.length === 0 && "—"}
                  <ul>
                    {row.payouts.map((payout) => (
                      <li key={payout.id}>
                        {payout.state === "paid" && payout.paidOn
                          ? t("publicPages.portal.commissions.paidOn", {
                              amount: amount.format(payout.amount),
                              day: day(payout.paidOn),
                            })
                          : t("publicPages.portal.commissions.toBePaid", {
                              amount: amount.format(payout.amount),
                            })}
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-4 text-xs text-[var(--color-text-muted)]">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => void load(page - 1)}
            className="rounded border border-[var(--color-border)] px-3 py-1.5 font-semibold disabled:opacity-50"
          >
            {t("publicPages.portal.commissions.newer")}
          </button>
          <span>{t("publicPages.portal.commissions.page", { page, pages })}</span>
          <button
            type="button"
            disabled={page >= pages}
            onClick={() => void load(page + 1)}
            className="rounded border border-[var(--color-border)] px-3 py-1.5 font-semibold disabled:opacity-50"
          >
            {t("publicPages.portal.commissions.older")}
          </button>
        </div>
      )}
    </div>
  );
}
