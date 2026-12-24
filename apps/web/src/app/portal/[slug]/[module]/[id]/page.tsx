"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import {
  fetchPortalRecord,
  PortalApiError,
  updatePortalRecord,
} from "@/modules/external-portal/portal-client";
import { usePortal } from "@/modules/external-portal/portal-context";
import {
  chosenValue,
  PortalInputs,
  PortalListInput,
  type PortalValues,
  portalInputValues,
  usePortalLists,
} from "@/modules/external-portal/portal-lists";
import {
  portalCellText,
  portalErrorMessage,
  portalFieldLabel,
  portalModuleLabel,
  portalValueText,
} from "@/modules/external-portal/portal-messages";
import { PortalNotFound } from "@/modules/external-portal/portal-not-found";
import type { PortalModule } from "@/modules/external-portal/types";

export default function PortalRecordDetailPage() {
  const params = useParams<{ slug: string; module: string; id: string }>();
  const slug = params?.slug ?? "";
  const moduleParam = (params?.module ?? "") as PortalModule;
  const recordId = params?.id ?? "";

  const { session, loading: sessionLoading, refresh } = usePortal();
  const t = useUiTranslations();
  const language = useUiLanguage();
  const moduleLabel = portalModuleLabel(moduleParam, t);
  // The translator is rebuilt each render; the loader reads it through a ref to stay stable.
  const tRef = useRef(t);
  tRef.current = t;

  const [record, setRecord] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Edit mode for own contact
  const [editing, setEditing] = useState(false);
  const [editValues, setEditValues] = useState<PortalValues>({});
  const [saving, setSaving] = useState(false);

  const moduleConfig = session?.userType?.modules?.[moduleParam];
  const isEnabled = Boolean(moduleConfig?.enabled);

  const isOwnContact =
    moduleParam === "Contacts" && session?.user?.recordId && session.user.recordId === recordId;

  // A partner changes the records of its company, and of the contacts only its own.
  const partner = session?.user.recordModule === "Partner_Contacts";
  const mayEdit = partner
    ? moduleParam !== "Partner_Contacts" || session?.user.recordId === recordId
    : isOwnContact;
  // What was decided about stays as it was sent.
  const decided = moduleParam === "Deal_Registrations" && record?.Reviewed_Time != null;
  const canEdit = Boolean(mayEdit && !decided && moduleConfig?.actions?.edit);

  const { lists, inputs, failed } = usePortalLists(
    slug,
    moduleParam,
    canEdit && editing,
    partner ? recordId : undefined,
  );

  const loadRecord = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPortalRecord(slug, moduleParam, recordId);
      const raw = (res.data ?? {}) as Record<string, unknown>;
      const fields = (raw.fields && typeof raw.fields === "object" ? raw.fields : {}) as Record<
        string,
        unknown
      >;
      const recordData: Record<string, unknown> = { id: raw.id ?? recordId, ...fields, ...raw };
      delete recordData.fields;
      setRecord(recordData);
      // Initialize edit values
      const initial: PortalValues = {};
      for (const [k, v] of Object.entries(recordData)) {
        if (v !== null && v !== undefined && typeof v !== "object") {
          initial[k] = String(v);
        } else if (Array.isArray(v) && v.every((item) => typeof item === "string")) initial[k] = v;
      }
      setEditValues(initial);
    } catch (err) {
      if (err instanceof PortalApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(
          portalErrorMessage(err, tRef.current, "publicPages.portal.errors.loadRecordFailed"),
        );
      }
    } finally {
      setLoading(false);
    }
  }, [slug, moduleParam, recordId]);

  useEffect(() => {
    if (!sessionLoading && session) {
      if (!isEnabled) {
        setNotFound(true);
        return;
      }
      void loadRecord();
    }
  }, [sessionLoading, session, isEnabled, loadRecord]);

  if (sessionLoading || loading) {
    return (
      <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
        {t("publicPages.portal.detail.loading")}
      </div>
    );
  }

  if (notFound || !isEnabled || !record) {
    return (
      <PortalNotFound
        slug={slug}
        title={t("publicPages.portal.detail.notFoundTitle")}
        message={t("publicPages.portal.detail.notFoundBody", { module: moduleLabel })}
      />
    );
  }

  // Determine editable field names for own contact
  const editableFieldNames = new Set(
    moduleConfig?.fields.filter((f) => f.mode === "edit").map((f) => f.apiName) ?? [],
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      // Pick only editable fields
      const patch: Record<string, unknown> = inputs
        ? portalInputValues(inputs, lists ?? [], editValues)
        : {};
      for (const key of inputs ? [] : editableFieldNames) {
        if (key in editValues) {
          const isList = lists?.some(({ apiName }) => apiName === key);
          patch[key] = isList ? chosenValue(editValues[key]) : editValues[key];
        }
      }
      await updatePortalRecord(slug, moduleParam, recordId, patch, language);
      await loadRecord();
      await refresh();
      setEditing(false);
    } catch (err) {
      setError(portalErrorMessage(err, t, "publicPages.portal.errors.updateRecordFailed"));
    } finally {
      setSaving(false);
    }
  };

  const fieldKeys = Object.keys(record);
  const shownValue = (field: string, value: unknown) =>
    typeof value === "string"
      ? portalValueText(session?.valueNames, language, moduleParam, field, value)
      : String(value);

  return (
    <div className="space-y-6" data-testid={`portal-record-detail-${moduleParam}`}>
      {/* Top Bar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Link
              href={`/portal/${encodeURIComponent(slug)}/${encodeURIComponent(moduleParam)}`}
              className="text-xs text-[var(--color-primary)] hover:underline"
            >
              {t("publicPages.portal.detail.backTo", { module: moduleLabel })}
            </Link>
          </div>
          <h1 className="mt-1 text-2xl font-bold text-[var(--color-text)]">
            {String(
              record.Full_Name ||
                (record.First_Name || record.Last_Name
                  ? `${record.First_Name || ""} ${record.Last_Name || ""}`.trim()
                  : "") ||
                record.Subject ||
                record.Case_Number ||
                record.Registration_Name ||
                record.Partner_Company_Name ||
                record.Deal_Name ||
                record.Account_Name ||
                record.id,
            )}
          </h1>
          <p className="text-xs text-[var(--color-text-muted)]">
            {t("publicPages.portal.detail.idLine", { module: moduleLabel, id: recordId })}
          </p>
        </div>

        {canEdit && (
          <div>
            {!editing ? (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="rounded bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--color-primary-hover)]"
                data-testid="portal-contact-edit-button"
              >
                {t(
                  `publicPages.portal.detail.${isOwnContact || !partner ? "editProfile" : "edit"}`,
                )}
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-text)]"
                  data-testid="portal-contact-cancel-button"
                >
                  {t("publicPages.portal.detail.cancel")}
                </button>
                <button
                  type="submit"
                  form="portal-edit-form"
                  disabled={saving || (!lists && !failed)}
                  className="rounded bg-[var(--color-primary)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--color-primary-hover)] disabled:opacity-50"
                  data-testid="portal-contact-save-button"
                >
                  {saving
                    ? t("publicPages.portal.detail.saving")
                    : t("publicPages.portal.detail.save")}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {(error || (editing && failed)) && (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error ?? t("publicPages.portal.errors.loadListsFailed")}
        </div>
      )}

      {/* Detail Fields Card */}
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-xs">
        {editing ? (
          <form id="portal-edit-form" onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {inputs && lists && (
                <PortalInputs
                  module={moduleParam}
                  inputs={inputs}
                  lists={lists}
                  values={editValues}
                  onChange={setEditValues}
                />
              )}
              {(partner ? [] : fieldKeys).map((key) => {
                const isFieldEditable = editableFieldNames.has(key);
                const val = editValues[key] ?? "";
                const list = lists?.find(({ apiName }) => apiName === key);

                if (!isFieldEditable) {
                  return (
                    <div key={key} className="rounded bg-[var(--color-bg-muted)] p-3">
                      <div className="text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">
                        {portalFieldLabel(key, t, language)}
                      </div>
                      <div className="mt-1 text-xs text-[var(--color-text)]">
                        {shownValue(key, record[key] ?? "—")}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={key}>
                    <label
                      htmlFor={`field-${key}`}
                      className="block text-xs font-semibold text-[var(--color-text)]"
                    >
                      {portalFieldLabel(key, t, language)}
                    </label>
                    {lists && list ? (
                      <PortalListInput
                        module={moduleParam}
                        id={`field-${key}`}
                        testId={`portal-input-${key}`}
                        list={list}
                        lists={lists}
                        values={editValues}
                        onChange={setEditValues}
                      />
                    ) : (
                      <input
                        id={`field-${key}`}
                        data-testid={`portal-input-${key}`}
                        type="text"
                        value={val}
                        onChange={(e) =>
                          setEditValues((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        className="mt-1 block w-full rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-text)] focus:border-[var(--color-primary)] focus:outline-none"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </form>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {fieldKeys.map((key) => {
              const val = record[key];

              // Check if val is a linked record reference
              const isLinkObject =
                val !== null && typeof val === "object" && "id" in val && "module" in val;

              return (
                <div key={key} className="space-y-1" data-testid={`portal-field-${key}`}>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                    {portalFieldLabel(key, t, language)}
                  </div>
                  <div className="text-xs font-semibold text-[var(--color-text)]">
                    {val === null || val === undefined ? (
                      <span className="text-[var(--color-text-muted)]">—</span>
                    ) : isLinkObject &&
                      session?.userType?.modules[(val as { module: PortalModule }).module]
                        ?.enabled ? (
                      <Link
                        href={`/portal/${encodeURIComponent(slug)}/${encodeURIComponent(String((val as { module: string }).module))}/${encodeURIComponent(String((val as { id: string }).id))}`}
                        className="text-[var(--color-primary)] hover:underline"
                      >
                        {String(
                          (val as { name?: string; id: string }).name || (val as { id: string }).id,
                        )}
                      </Link>
                    ) : (
                      <span>
                        {portalCellText(session?.valueNames, language, moduleParam, key, val)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
