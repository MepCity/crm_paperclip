"use client";

import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Named } from "@/modules/automation-rules/types";

/** The files a script loads before its code, in the order they were ticked. */
export function ResourceChoice({
  resources,
  chosen,
  onChange,
}: {
  resources: readonly Named[];
  chosen: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  const t = useUiTranslations();
  const max = CLIENT_CODE_LIMITS.resourcesPerPage;
  const ordered = [
    ...chosen.flatMap((id) => resources.find((one) => one.id === id) ?? []),
    ...resources.filter(({ id }) => !chosen.includes(id)),
  ];
  return (
    <section aria-label={t("clientCode.resources.title")} className="space-y-2 text-sm">
      <h3 className="text-lg font-semibold text-text">{t("clientCode.resources.title")}</h3>
      <p className="text-text-muted">
        {resources.length
          ? t("clientCode.resources.choiceHint", { max })
          : t("clientCode.resources.choiceEmpty")}
      </p>
      <div className="max-h-48 space-y-1 overflow-y-auto">
        {ordered.map(({ id, name }) => (
          <label key={id} className="flex items-center gap-2 text-text">
            <input
              type="checkbox"
              checked={chosen.includes(id)}
              disabled={!chosen.includes(id) && chosen.length >= max}
              onChange={(event) =>
                onChange(
                  event.target.checked ? [...chosen, id] : chosen.filter((other) => other !== id),
                )
              }
            />
            {name}
          </label>
        ))}
      </div>
    </section>
  );
}
