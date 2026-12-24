"use client";

import type { ValueImpact } from "@crm/core/records/global-set-service";
import { useId } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

/** Asks which value takes the place of each one that records hold. */
export function ValueReplacements({
  message,
  impacts,
  options,
  replace,
  onChange,
}: {
  message: string;
  impacts: readonly ValueImpact[];
  options: readonly { id: string; label: string }[];
  replace: Readonly<Record<string, string>>;
  onChange: (replace: Record<string, string>) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const id = useId();
  const blocked = impacts.filter(({ uses }) => uses.length);
  const held = impacts.filter(({ records, uses }) => records && !uses.length);
  return (
    <div className="flex flex-col gap-3 text-sm text-text">
      {blocked.length ? (
        <div role="alert">
          <p>{t("settings.globalSets.blocked")}</p>
          <dl className="mt-2">
            {blocked.map(({ value, label, uses }) => (
              <div key={value} className="mb-2">
                <dt className="font-semibold">{label}</dt>
                {uses.map(({ kind, name, module }) => (
                  <dd key={`${kind} ${name} ${module}`} className="ml-4 break-words">
                    {[
                      t(`settings.fieldEditor.uses.${kind}` as MessageKey),
                      module && display.getModulePlural(module),
                      name,
                    ]
                      .filter(Boolean)
                      .join(": ")}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      {held.length ? (
        <>
          <p>{message}</p>
          {held.map(({ value, label, records }, index) => (
            <div key={value} className="grid grid-cols-2 items-center gap-3">
              <label htmlFor={`${id}-${index}`}>
                {t("settings.globalSets.replaceFor", { name: label })}{" "}
                <span className="text-text-muted">
                  ({t("settings.globalSets.records", { count: records })})
                </span>
              </label>
              <select
                id={`${id}-${index}`}
                value={replace[value] ?? ""}
                className={controlClass}
                onChange={(event) => onChange({ ...replace, [value]: event.target.value })}
              >
                <option value="">{t("settings.globalSets.choose")}</option>
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}
