"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type React from "react";
import { useEffect, useState } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { createPortalRecord } from "@/modules/external-portal/portal-client";
import { usePortal } from "@/modules/external-portal/portal-context";
import {
  PortalInputs,
  type PortalValues,
  portalInputValues,
  usePortalLists,
} from "@/modules/external-portal/portal-lists";
import { portalErrorMessage, portalModuleLabel } from "@/modules/external-portal/portal-messages";
import { PortalNotFound } from "@/modules/external-portal/portal-not-found";

const MODULE = "Deal_Registrations";

/** A partner tells about a deal of its own; what is already known here is never said. */
export default function PortalRegisterDealPage() {
  const slug = useParams<{ slug: string }>()?.slug ?? "";
  const router = useRouter();
  const { session, loading } = usePortal();
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [values, setValues] = useState<PortalValues>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const config = session?.userType?.modules?.[MODULE];
  const canCreate = Boolean(config?.enabled && config.actions.create);
  const { lists, inputs, failed } = usePortalLists(slug, MODULE, canCreate, null);
  useEffect(() => {
    if (lists)
      setValues(
        Object.fromEntries(
          lists.flatMap(({ apiName, defaultValue }) =>
            defaultValue === null ? [] : [[apiName, defaultValue as string | string[]]],
          ),
        ),
      );
  }, [lists]);

  if (loading)
    return (
      <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
        {t("publicPages.portal.loading")}
      </div>
    );
  if (!canCreate)
    return (
      <PortalNotFound
        slug={slug}
        title={t("publicPages.portal.newCase.accessDeniedTitle")}
        message={t("publicPages.portal.registration.denied")}
      />
    );
  const back = `/portal/${encodeURIComponent(slug)}/${MODULE}`;
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { id } = await createPortalRecord(
        slug,
        MODULE,
        Object.fromEntries(
          Object.entries(portalInputValues(inputs ?? [], lists ?? [], values)).filter(
            ([, value]) => value !== null,
          ),
        ),
        language,
      );
      router.push(`${back}/${encodeURIComponent(id)}`);
    } catch (failure) {
      setError(portalErrorMessage(failure, t, "publicPages.portal.registration.failed"));
      setSubmitting(false);
    }
  };
  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="portal-register-deal">
      <div>
        <Link href={back} className="text-xs text-[var(--color-primary)] hover:underline">
          {t("publicPages.portal.detail.backTo", { module: portalModuleLabel(MODULE, t) })}
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-[var(--color-text)]">
          {t("publicPages.portal.registration.title")}
        </h1>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          {t("publicPages.portal.registration.intro")}
        </p>
      </div>
      {(error || failed) && (
        <div
          role="alert"
          className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700"
        >
          {error ?? t("publicPages.portal.errors.loadListsFailed")}
        </div>
      )}
      <form
        onSubmit={send}
        className="space-y-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-xs"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {inputs && lists && (
            <PortalInputs
              module={MODULE}
              inputs={inputs}
              lists={lists}
              values={values}
              onChange={setValues}
            />
          )}
        </div>
        <div className="flex justify-end gap-3 border-t border-[var(--color-border)] pt-3">
          <Link
            href={back}
            className="rounded border border-[var(--color-border)] px-4 py-2 text-xs font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-bg-muted)]"
          >
            {t("publicPages.portal.newCase.cancel")}
          </Link>
          <button
            type="submit"
            disabled={submitting || !inputs}
            className="rounded bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--color-primary-hover)] disabled:opacity-50"
          >
            {t(`publicPages.portal.registration.${submitting ? "submitting" : "submit"}`)}
          </button>
        </div>
      </form>
    </div>
  );
}
