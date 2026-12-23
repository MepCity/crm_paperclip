"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import {
  type ConversionTargetData,
  currentPairs,
  type MappedField,
  mappingChanges,
  type Pairs,
  withPair,
} from "./conversion-mapping";
import { sendFieldCommand } from "./fields-api";

export function ConversionMappingScreen({
  orgSlug,
  revision,
  leadFields,
  targets,
}: {
  orgSlug: string;
  revision: string;
  leadFields: MappedField[];
  targets: ConversionTargetData[];
}) {
  const t = useUiTranslations();
  const text = (key: string, values?: Record<string, string>) =>
    t(`settings.conversionMapping.${key}` as MessageKey, values);
  const copy = useSettingsLabel();
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const [pairs, setPairs] = useState<Record<string, Pairs>>(() =>
    Object.fromEntries(targets.map((target) => [target.module, currentPairs(target)])),
  );
  const [changed, keep] = useChanged(pairs);
  const unsaved = useUnsavedChanges(changed);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = sending || refreshing;
  const [result, setResult] = useState<{ ok: boolean; stale: boolean; message: string } | null>(
    null,
  );
  const labels = useMemo(() => {
    const label = (module: string, field: MappedField) =>
      copy(display.getFieldLabel(module, field));
    const byLabel = (a: { label: string }, b: { label: string }) =>
      a.label.localeCompare(b.label, display.language);
    const named = (module: string, fields: MappedField[]) =>
      fields.map((f) => ({ apiName: f.apiName, label: label(module, f) })).sort(byLabel);
    return {
      leads: named("Leads", leadFields),
      targets: Object.fromEntries(targets.map((x) => [x.module, named(x.module, x.fields)])),
    };
  }, [leadFields, targets, display, copy]);
  // Lead fields nothing can hold, such as the picture, are not offered.
  const rows = labels.leads.filter((field) =>
    targets.some((target) => target.fits[field.apiName]?.length),
  );

  async function save() {
    setSending(true);
    const mapping = Object.fromEntries(
      targets.map((target) => [target.module, mappingChanges(target, pairs[target.module] ?? {})]),
    );
    const saved = await sendFieldCommand(orgSlug, "Leads", "PATCH", "mapping", revision, {
      type: "conversion.patch",
      mapping,
    });
    setSending(false);
    setResult(
      saved.ok
        ? { ok: true, stale: false, message: "" }
        : { ok: false, stale: saved.stale, message: saved.message },
    );
    if (!saved.ok) return;
    keep(pairs);
    startRefresh(() => router.refresh());
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      {unsaved.dialog}
      <Link
        href={`/crm/${orgSlug}/settings/modules/Leads/fields`}
        className="mb-3 flex w-fit items-center gap-1 text-sm font-semibold text-text"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {text("back")}
      </Link>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">{text("title")}</h1>
          <p className="mt-1 text-sm text-text-muted">{text("help")}</p>
        </div>
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-text disabled:opacity-60"
        >
          {t("common.actions.save")}
        </button>
      </div>
      {result ? (
        <div
          role={result.ok ? "status" : "alert"}
          className="mb-3 flex items-center gap-3 rounded-md border border-border px-3 py-2 text-sm text-text"
        >
          {result.ok
            ? text("saved")
            : result.stale
              ? t("settings.fieldEditor.errors.stale")
              : result.message || t("settings.fieldEditor.errors.save")}
          {result.stale ? (
            <button
              type="button"
              className="rounded-md border border-border px-3 py-1"
              onClick={() => {
                setResult(null);
                startRefresh(() => router.refresh());
              }}
            >
              {t("settings.fieldEditor.refresh")}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="overflow-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-surface">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold text-text">
                {text("leadField")}
              </th>
              {targets.map((target) => (
                <th key={target.module} scope="col" className="px-4 py-3 font-semibold text-text">
                  {copy(target.module)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((field) => (
              <tr key={field.apiName} className="border-b border-border last:border-0">
                <th scope="row" className="px-4 py-2 font-normal text-text">
                  {field.label}
                </th>
                {targets.map((target) => {
                  const own = pairs[target.module] ?? {};
                  const value = Object.keys(own).find((name) => own[name] === field.apiName) ?? "";
                  // A built-in pair stays listed even where the general rule would not offer it.
                  const offered = new Set([...(target.fits[field.apiName] ?? []), value]);
                  return (
                    <td key={target.module} className="px-4 py-2">
                      <select
                        aria-label={text("choose", {
                          target: copy(target.module),
                          field: field.label,
                        })}
                        value={value}
                        onChange={(event) => {
                          setResult(null);
                          setPairs({
                            ...pairs,
                            [target.module]: withPair(own, field.apiName, event.target.value),
                          });
                        }}
                        className="w-full rounded-md border border-border bg-surface px-2 py-1 text-sm"
                      >
                        <option value="">{text("none")}</option>
                        {labels.targets[target.module]
                          ?.filter((option) => offered.has(option.apiName))
                          .map((option) => (
                            <option key={option.apiName} value={option.apiName}>
                              {option.label}
                            </option>
                          ))}
                      </select>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
