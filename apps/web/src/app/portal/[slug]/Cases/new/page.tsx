"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type React from "react";
import { useEffect, useState } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { createPortalRecord } from "@/modules/external-portal/portal-client";
import { usePortal } from "@/modules/external-portal/portal-context";
import {
  chosenValue,
  PortalListInput,
  type PortalValues,
  usePortalLists,
} from "@/modules/external-portal/portal-lists";
import {
  portalErrorMessage,
  portalFieldLabel,
  portalModuleLabel,
} from "@/modules/external-portal/portal-messages";
import { PortalNotFound } from "@/modules/external-portal/portal-not-found";

export default function PortalNewCasePage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? "";
  const router = useRouter();

  const { session, loading: sessionLoading } = usePortal();
  const t = useUiTranslations();
  const language = useUiLanguage();

  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [values, setValues] = useState<PortalValues>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const casesConfig = session?.userType?.modules?.Cases;
  const canCreate = Boolean(casesConfig?.enabled && casesConfig?.actions?.create);

  const { lists, failed } = usePortalLists(slug, "Cases", canCreate);
  useEffect(() => {
    const initial = lists?.flatMap(({ apiName, defaultValue, options }) => {
      const medium = apiName === "Priority" && options.some((o) => o.storedValue === "Medium");
      const value = defaultValue ?? (medium ? "Medium" : null);
      return value === null ? [] : [[apiName, value as string | string[]]];
    });
    if (initial) setValues(Object.fromEntries(initial));
  }, [lists]);

  // The user type decides what may be written; a field it cannot edit is neither shown nor sent.
  const editable = new Set(
    casesConfig?.fields.filter((field) => field.mode === "edit").map((field) => field.apiName),
  );

  if (sessionLoading) {
    return (
      <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
        {t("publicPages.portal.loading")}
      </div>
    );
  }

  if (!canCreate) {
    return (
      <PortalNotFound
        slug={slug}
        title={t("publicPages.portal.newCase.accessDeniedTitle")}
        message={t("publicPages.portal.newCase.accessDeniedBody")}
      />
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim()) {
      setError(t("publicPages.portal.newCase.subjectRequired"));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const chosen = (lists ?? []).flatMap(({ apiName }) => {
        const value = chosenValue(values[apiName]);
        return value === null ? [] : [[apiName, value]];
      });
      const res = await createPortalRecord(
        slug,
        "Cases",
        {
          Subject: subject.trim(),
          ...(editable.has("Description") && description.trim()
            ? { Description: description.trim() }
            : {}),
          ...Object.fromEntries(chosen),
        },
        language,
      );
      router.push(`/portal/${encodeURIComponent(slug)}/Cases/${encodeURIComponent(res.id)}`);
    } catch (err) {
      setError(portalErrorMessage(err, t, "publicPages.portal.errors.createCaseFailed"));
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6" data-testid="portal-new-case-page">
      <div>
        <div className="flex items-center gap-2">
          <Link
            href={`/portal/${encodeURIComponent(slug)}/Cases`}
            className="text-xs text-[var(--color-primary)] hover:underline"
          >
            {t("publicPages.portal.newCase.backToCases", {
              module: portalModuleLabel("Cases", t),
            })}
          </Link>
        </div>
        <h1 className="mt-2 text-2xl font-bold text-[var(--color-text)]">
          {t("publicPages.portal.newCase.title")}
        </h1>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          {t("publicPages.portal.newCase.intro")}
        </p>
      </div>

      {(error || failed) && (
        <div
          data-testid="portal-case-error"
          className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700"
        >
          {error ?? t("publicPages.portal.errors.loadListsFailed")}
        </div>
      )}

      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-xs">
        <form onSubmit={handleSubmit} data-testid="portal-new-case-form" className="space-y-4">
          <div>
            <label
              htmlFor="case-subject"
              className="block text-xs font-semibold text-[var(--color-text)]"
            >
              {portalFieldLabel("Subject", t, language)} <span className="text-red-500">*</span>
            </label>
            <input
              id="case-subject"
              data-testid="portal-case-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="mt-1 block w-full rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-text)] focus:border-[var(--color-primary)] focus:outline-none"
              placeholder={t("publicPages.portal.newCase.subjectPlaceholder")}
            />
          </div>

          {lists?.map((list) => {
            const id = `case-${list.apiName.toLowerCase().replaceAll("_", "-")}`;
            return (
              <div key={list.apiName}>
                <label
                  htmlFor={id}
                  className="block text-xs font-semibold text-[var(--color-text)]"
                >
                  {portalFieldLabel(list.apiName, t, language)}
                </label>
                <PortalListInput
                  module="Cases"
                  id={id}
                  testId={`portal-${id}`}
                  list={list}
                  lists={lists}
                  values={values}
                  onChange={setValues}
                />
              </div>
            );
          })}

          {editable.has("Description") && (
            <div>
              <label
                htmlFor="case-description"
                className="block text-xs font-semibold text-[var(--color-text)]"
              >
                {portalFieldLabel("Description", t, language)}
              </label>
              <textarea
                id="case-description"
                data-testid="portal-case-description"
                rows={5}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 block w-full rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-text)] focus:border-[var(--color-primary)] focus:outline-none"
                placeholder={t("publicPages.portal.newCase.descriptionPlaceholder")}
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[var(--color-border)]">
            <Link
              href={`/portal/${encodeURIComponent(slug)}/Cases`}
              className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2 text-xs font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-text)]"
            >
              {t("publicPages.portal.newCase.cancel")}
            </Link>
            <button
              type="submit"
              disabled={submitting || (!lists && !failed)}
              data-testid="portal-case-submit"
              className="rounded bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--color-primary-hover)] disabled:opacity-50"
            >
              {submitting
                ? t("publicPages.portal.newCase.submitting")
                : t("publicPages.portal.newCase.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
